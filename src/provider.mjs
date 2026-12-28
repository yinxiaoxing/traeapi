import { AGENT, CLIENT_ID, IDE_VERSION, DEVICE_BRAND, ID, catalog, initialModels } from "./catalog.mjs"
import { accessToken } from "./token.mjs"
import { chatStream, toOpenAI } from "./agentv3.mjs"
import { fetchModels, cachedModels } from "./models.mjs"
import { accountUsage, checkin as runCheckin } from "./account.mjs"
import { newIdentity } from "./identity.mjs"
import { hex } from "./util.mjs"
import { toolPrompt, makeParser, eventsToChunks } from "./tools.mjs"

const CB = "http://127.0.0.1:18080/authorize"
const RAW = new Map() // 纯 refreshToken 账号的临时身份（进程内）

function keyOf(auth) {
  if (!auth) return ""
  if (typeof auth === "string") return auth.trim()
  const key = typeof auth.key === "string" ? auth.key.trim() : ""
  if (key) return key
  if (typeof auth.refresh === "string" && auth.refresh.trim()) {
    const m = auth.metadata && typeof auth.metadata === "object" ? auth.metadata : {}
    const c = { rt: auth.refresh.trim() }
    if (auth.access) c.at = auth.access
    if (auth.expires) c.exp = Number(auth.expires)
    if (auth.uid || m.uid) c.uid = auth.uid || m.uid
    if (m.device) c.device = m.device
    if (m.machine) c.machine = m.machine
    if (m.deviceKey) c.key = m.deviceKey
    if (m.pub) c.pub = m.pub
    if (m.name) c.name = m.name
    return JSON.stringify(c)
  }
  return ""
}

function jwtExp(at) {
  try {
    const p = String(at || "").split(".")
    if (p.length !== 3) return 0
    const b = Buffer.from(p[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")
    return Number(JSON.parse(b).exp || 0) * 1000
  } catch (e) {
    return 0
  }
}

function metaOf(cred) {
  return { device: cred.device, machine: cred.machine, deviceKey: cred.key, pub: cred.pub, name: cred.name || "", uid: cred.uid || "" }
}

// magpie 的 auth 结果契约：只有 access/refresh/expires 会落库成 auth 账号（有「有效期」、
// 可续期）；一旦同时给出 key，host 会把它当成 opaque token（hasToken=True / longLived=True），
// 账号就没有有效期、也不能续期。所以这里不再返回 key，设备信息放 metadata，
// keyOf() 会用 refresh+metadata 还原完整凭据。
function authOf(cred) {
  const exp = Number(cred.exp || 0) || jwtExp(cred.at)
  cred.exp = exp
  return {
    type: "success",
    access: cred.at || "",
    refresh: cred.rt || "",
    expires: exp,
    accountId: cred.name || (cred.uid ? "Trae " + String(cred.uid).slice(0, 8) : "Trae"),
    uid: cred.uid || "",
    metadata: metaOf(cred),
  }
}

function parseCred(raw) {
  const text = raw.trim()
  if (text.startsWith("{")) {
    const c = JSON.parse(text)
    if (!c.rt || !c.device || !c.key) throw new Error("账号凭据不完整，请重新登录")
    return c
  }
  let cred = RAW.get(text)
  if (!cred) {
    throw Object.assign(new Error("该账号缺少设备凭据，请在面板里用「Trae 授权码登录」重新添加"), { status: 401 })
  }
  return cred
}

async function prepareRaw(rt) {
  const ident = await newIdentity()
  const cred = { rt, uid: "", ...ident }
  RAW.set(rt, cred)
  return cred
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

// 把上游正文里的 <tool_call> 协议切出来，转成 OpenAI 的 tool_calls 增量
async function* withTools(source, id, model, state) {
  const parser = makeParser()
  const created = Math.floor(Date.now() / 1000)
  const mk = (delta, finish) => {
    const choice = { index: 0, delta: delta || {} }
    if (finish) choice.finish_reason = finish
    return { id, object: "chat.completion.chunk", created, model, choices: [choice] }
  }
  for await (const chunk of source) {
    const c = chunk.choices && chunk.choices[0]
    const d = (c && c.delta) || {}
    if (d.content) {
      for (const x of eventsToChunks(parser.push(d.content), mk, state)) yield x
      continue
    }
    if (c && c.finish_reason) {
      state.finish = c.finish_reason
      continue
    }
    if (d.reasoning_content) yield chunk
  }
  for (const x of eventsToChunks(parser.flush(), mk, state)) yield x
}

export function createProvider(fetchImpl) {
  function loginURL(ident) {
    const q = new URLSearchParams({
      login_version: "1", auth_from: "solo", login_channel: "native_ide",
      plugin_version: "2.3.62834", auth_type: "local", client_id: CLIENT_ID,
      redirect: "0", login_trace_id: hex(8), auth_callback_url: CB,
      machine_id: ident.machine, device_id: ident.device,
      x_device_id: ident.device, x_machine_id: ident.machine,
      x_device_brand: DEVICE_BRAND, x_device_type: "windows", x_os_version: "Windows 10 Pro",
      x_env: "", x_app_version: IDE_VERSION, x_app_type: "stable", hide_saas_login: "false",
    })
    return "https://www.trae.cn/authorization?" + q.toString()
  }

  function parseCallback(raw, ident) {
    const u = new URL(String(raw).trim())
    const p = u.searchParams
    let rt = p.get("refreshToken") || ""
    const bag = p.get("data") || ""
    if (!rt && bag && !bag.startsWith("{") && !bag.startsWith("%7B")) rt = bag
    let uid = ""
    const ui = p.get("userInfo")
    if (ui) { try { const o = JSON.parse(ui); uid = String(o.UserID ?? o.userID ?? o.UserId ?? "") } catch { /* 忽略 */ } }
    if (!rt && bag) {
      try { const o = JSON.parse(bag); rt = o.refreshToken || o.RefreshToken || ""; uid = uid || String(o.UserID || "") } catch { /* 忽略 */ }
    }
    if (!rt) {
      const jwt = p.get("userJwt")
      if (jwt) { try { const o = JSON.parse(jwt); rt = o.RefreshToken || ""; uid = uid || String(o.UserID || "") } catch { /* 忽略 */ } }
    }
    if (!rt) throw new Error("回调地址中没有 refreshToken/data 参数")
    let at = "", exp = 0
    const jwtRaw = p.get("userJwt") || p.get("user_jwt") || ""
    if (jwtRaw && jwtRaw.split(".").length === 3) {
      at = jwtRaw
      try {
        const part = jwtRaw.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
        const pl = JSON.parse(Buffer.from(part, "base64").toString("utf8"))
        exp = Number(pl.exp || 0) * 1000
      } catch { /* ignore */ }
    }
    return { rt, uid, at, exp, ...ident }
  }

  async function complete(resolveCred, request) {
    const cred = await resolveCred()
    const payload = await request.json()
    const tp = toolPrompt(payload.tools || payload.functions, payload.tool_choice || payload.function_call)
    const at = await accessToken(cred, fetchImpl, request.signal)
    const { response, model } = await chatStream({
      cred, at, payload, fetchImpl, signal: request.signal,
      nativeTools: false, extraSystem: tp,
    })
    const id = "chatcmpl-" + hex(8)
    const created = Math.floor(Date.now() / 1000)
    const state = { seq: 0, calls: false, finish: "stop" }
    const src = withTools(toOpenAI(response, model, id), id, model, state)
    if (!payload.stream) {
      let content = "", reasoning = ""
      const calls = []
      for await (const chunk of src) {
        const c = chunk.choices && chunk.choices[0]
        const d = (c && c.delta) || {}
        if (d.content) content += d.content
        if (d.reasoning_content) reasoning += d.reasoning_content
        if (d.tool_calls) for (const tc of d.tool_calls) calls.push(tc)
      }
      const msg = { role: "assistant", content }
      if (reasoning) msg.reasoning_content = reasoning
      if (calls.length) {
        msg.tool_calls = calls.map((c, i) => ({
          id: c.id || "call_" + i, type: "function",
          function: { name: c.function.name, arguments: c.function.arguments },
        }))
      }
      const finish = calls.length ? "tool_calls" : (state.finish || "stop")
      return json({ id, object: "chat.completion", created, model, choices: [{ index: 0, message: msg, finish_reason: finish }] })
    }
    const stream = new ReadableStream({
      async start(controller) {
        const enc = new TextEncoder()
        const send = (obj) => controller.enqueue(enc.encode("data: " + JSON.stringify(obj) + "\n\n"))
        try {
          send({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: { role: "assistant" } }] })
          for await (const chunk of src) send(chunk)
          const finish = state.calls ? "tool_calls" : (state.finish || "stop")
          send({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta: {}, finish_reason: finish }] })
          controller.enqueue(enc.encode("data: [DONE]\n\n"))
        } catch (e) {
          send({ error: { message: e.message || "Trae 流式中断", type: "upstream_error" } })
        } finally {
          try { controller.close() } catch { /* 已关闭 */ }
        }
      },
      cancel() { response.body?.cancel?.() },
    })
    return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" } })
  }

  function makeFetch(resolveCred) {
    return async (input, init = {}) => {
      const request = new Request(input, init)
      const url = new URL(request.url)
      if (request.method === "GET" && url.pathname.endsWith("/models")) {
        let cred = null
        try { cred = await resolveCred() } catch { /* 账号未就绪时退回种子列表 */ }
        const live = cred ? cachedModels(cred.rt) : null
        const data = live ? live.map(m => ({ id: m.id, object: "model", owned_by: m.owned_by, name: m.name })) : catalog()
        return json({ object: "list", data })
      }
      if (request.method === "POST" && (url.pathname.endsWith("/chat/completions") || url.pathname.endsWith("/responses"))) {
        try {
          return await complete(resolveCred, request)
        } catch (e) {
          if (request.signal?.aborted) throw e
          const status = e.status || (/4011|403/.test(e.message) ? 403 : 502)
          return json({ error: { message: e.message || "Trae 请求失败", type: "upstream_error", code: String(e.status || "") } }, status)
        }
      }
      return json({ error: { message: "不支持的请求：" + request.method + " " + url.pathname } }, 404)
    }
  }

  return {
    async config(config) {
      config.provider ??= {}
      const current = config.provider[ID] ?? {}
      config.provider[ID] = {
        name: "TraeAPI", npm: "@ai-sdk/openai-compatible", api: AGENT,
        ...current, models: { ...initialModels(), ...(current.models || {}) },
      }
    },
    provider: {
      id: ID,
      async models(provider, { auth, signal } = {}) {
        const previous = { ...initialModels(), ...(provider?.models || {}) }
        try {
          const raw = typeof auth === "function" ? keyOf(await auth()) : keyOf(auth)
          if (!raw) return previous
          const cred = raw.startsWith("{") ? parseCred(raw) : (RAW.get(raw) || await prepareRaw(raw))
          const list = await fetchModels(cred, fetchImpl, signal)
          const out = {}
          for (const m of list) out[m.id] = { name: m.name, provider: ID }
          return Object.keys(out).length ? out : previous
        } catch (e) {
          signal?.throwIfAborted?.()
          if (!Object.keys(previous).length) throw e
          return previous
        }
      },
    },
    auth: {
      provider: ID,
      methods: [
        {
          type: "oauth", label: "Trae 授权码登录",
          async authorize() {
            const ident = await newIdentity()
            return {
              url: loginURL(ident), method: "code",
              instructions: "在浏览器打开并登录 Trae，授权后复制地址栏里的完整回调地址（含 refreshToken 或 data 参数），粘贴到下面。",
              async callback(code) {
                try {
                  const cred = parseCallback(code, ident)
                  try {
                    await accessToken(cred, fetchImpl)
                  } catch (e) {
                    // 换票失败不阻断登录：有 userJwt 或 refreshToken 就先把账号收下
                    if (!(cred.at && Number(cred.exp || 0) > Date.now() + 60000) && !(e.stale && cred.rt)) {
                      return { type: "failed", error: e.message || "授权失败" }
                    }
                  }
                  return authOf(cred)
                } catch (e) {
                  return { type: "failed", error: e.message || "授权失败" }
                }
              },
            }
          },
        },
        {
          type: "api", label: "已有 refreshToken，直接填写", placeholder: "粘贴 Trae refreshToken",
          async verify(key) {
            try {
              const cred = await prepareRaw(String(key).trim())
              await accessToken(cred, fetchImpl)
              return authOf(cred)
            } catch (e) {
              return { type: "failed", error: e.message || "refreshToken 无效" }
            }
          },
        },
      ],
      async refresh(auth) {
        const raw = keyOf(auth)
        if (!raw) return { signIn: "expired" }
        let cred
        try {
          cred = raw.startsWith("{") ? parseCred(raw) : (RAW.get(raw) || await prepareRaw(raw))
        } catch (e) {
          return { signIn: "expired" }
        }
        try {
          await accessToken(cred, fetchImpl)
        } catch (e) {
          if (/20(1|4|5)\d\d|invalid|expired|失效|revoked/i.test(String(e.message || ""))) {
            return { signIn: "expired" }
          }
          if (!(Number(cred.exp || 0) > Date.now() + 60000)) return {}
        }
        return {
          access: cred.at || "",
          refresh: cred.rt || "",
          expires: Number(cred.exp || 0) || jwtExp(cred.at),
          accountId: cred.name || (cred.uid ? "Trae " + String(cred.uid).slice(0, 8) : "Trae"),
          uid: cred.uid || "",
          metadata: metaOf(cred),
        }
      },
      async loader(getAuth) {
        const raw = keyOf(await getAuth())
        if (!raw) return {}
        let cred
        try {
          if (raw.startsWith("{")) cred = parseCred(raw)
          else cred = RAW.get(raw) || await prepareRaw(raw)
        } catch (e) {
          return { error: e.message || "账号凭据无效，请重新登录" }
        }
        return {
          baseURL: AGENT, apiKey: ID,
          async fetch(input, init) {
            return makeFetch(async () => cred)(input, init)
          },
        }
      },
      async usage(getAuth, _provider, options = {}) {
        const raw = keyOf(await getAuth())
        if (!raw) return { signIn: "expired", windows: [] }
        let cred
        try {
          cred = raw.startsWith("{") ? parseCred(raw) : (RAW.get(raw) || await prepareRaw(raw))
        } catch (e) {
          return { error: e.message, windows: [] }
        }
        try {
          return await accountUsage(cred, fetchImpl, options.signal)
        } catch (e) {
          return { error: e.message || "额度查询失败", windows: [] }
        }
      },
      // 签到中心靠「有没有这个钩子」判定 provider 支持签到
      async checkin(getAuth, _provider) {
        const raw = keyOf(await getAuth())
        if (!raw) return { outcome: "ineligible", message: "账号未登录" }
        let cred
        try {
          cred = raw.startsWith("{") ? parseCred(raw) : (RAW.get(raw) || await prepareRaw(raw))
        } catch (e) {
          return { outcome: "failed", message: e.message || "账号凭据无效" }
        }
        try {
          const at = await accessToken(cred, fetchImpl)
          const r = await runCheckin(cred, at, fetchImpl)
          if (!r.claimed) {
            const code = r.code == null ? "" : "（code=" + r.code + "）"
            return {
              outcome: "failed",
              message: (r.message || "签到失败") + code,
            }
          }
          const credit = Number(r.credits || r.extraCredits || 0)
          const res = {
            outcome: r.code === 9095 ? "done" : "claimed",
            message: r.message || (r.code === 9095 ? "今日已签到" : "签到成功"),
          }
          if (credit > 0) res.credit = credit
          return res
        } catch (e) {
          return { outcome: "failed", message: e.message || "签到请求失败" }
        }
      },
    },
  }
}
