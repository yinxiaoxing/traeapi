import { CLIENT_ID, OAUTH, UA } from "./catalog.mjs"
import { hex, b64, utf8, derToP1363 } from "./util.mjs"
import { importKey } from "./identity.mjs"
import fs from "node:fs"
import { createHash } from "node:crypto"

const CACHE = new Map()
const INFLIGHT = new Map()
const STORE_DIR = "/data/traeapi-tokens"

// refreshToken 每次 ExchangeToken 都会轮换，必须落盘，否则重启后旧票直接 20101。
function sid(cred) {
  const base = String(cred.uid || cred.device || cred.rt || "anon")
  return createHash("sha256").update(base).digest("hex").slice(0, 24)
}
function readStore(id) {
  try {
    const j = JSON.parse(fs.readFileSync(STORE_DIR + "/" + id + ".json", "utf8"))
    if (j && typeof j === "object") return j
  } catch {}
  return null
}
function writeStore(id, data) {
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true })
    const f = STORE_DIR + "/" + id + ".json"
    fs.writeFileSync(f + ".tmp", JSON.stringify(data))
    fs.renameSync(f + ".tmp", f)
  } catch {}
}
const EXCHANGE = OAUTH + "/trae/api/v3/oauth/ExchangeToken"

function lockPath(id) {
  return STORE_DIR + "/" + id + ".lock"
}
// 宿主可能按请求重建模块实例，进程内 INFLIGHT 挡不住并发；用排他锁文件串行化换票。
async function withLock(id, fn) {
  let fd = null
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true })
    const p = lockPath(id)
    const deadline = Date.now() + 20000
    for (;;) {
      try {
        fd = fs.openSync(p, "wx")
        break
      } catch (e) {
        if (e.code !== "EEXIST") break
        try {
          const st = fs.statSync(p)
          if (Date.now() - st.mtimeMs > 60000) { fs.unlinkSync(p); continue }
        } catch {}
        if (Date.now() > deadline) break
        await new Promise(r => setTimeout(r, 120))
      }
    }
  } catch {}
  try {
    return await fn()
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch {}
      try { fs.unlinkSync(lockPath(id)) } catch {}
    }
  }
}

export async function accessToken(cred, fetchImpl, signal) {
  const id = sid(cred)
  const saved = readStore(id)
  if (saved) {
    if (saved.rt) cred.rt = saved.rt
    if (saved.at && Number(saved.exp) > Date.now() + 60000) return saved.at
  }
  const hit = CACHE.get(id)
  if (hit && hit.exp > Date.now() + 60000 && hit.rt === cred.rt) return hit.at
  const running = INFLIGHT.get(id)
  if (running) return running
  const job = withLock(id, async () => {
    // 抢到锁后重读：这段时间里别的实例可能已经换过票
    const cur = readStore(id)
    if (cur) {
      if (cur.rt) cred.rt = cur.rt
      if (cur.at && Number(cur.exp) > Date.now() + 60000) {
        CACHE.set(id, { at: cur.at, exp: Number(cur.exp), rt: cred.rt })
        return cur.at
      }
    }
    try {
      return await exchange(cred, fetchImpl, signal)
    } catch (e) {
      // refreshToken 已被并发轮换：用盘上最新的票重试一次
      const last = readStore(id)
      if (last?.rt && last.rt !== cred.rt) {
        cred.rt = last.rt
        return await exchange(cred, fetchImpl, signal)
      }
      throw e
    }
  }).finally(() => INFLIGHT.delete(id))
  INFLIGHT.set(id, job)
  return job
}

export async function exchange(cred, fetchImpl, signal) {
  if (!cred.key) return legacyExchange(cred, fetchImpl, signal)
  try {
    return await exchangeV3(cred, fetchImpl, signal)
  } catch (e) {
    if (!e.proof && !/20405|20403|设备证明/.test(e.message)) throw e
    return legacyExchange(cred, fetchImpl, signal)
  }
}

async function legacyExchange(cred, fetchImpl, signal) {
  const body = { ClientID: CLIENT_ID, RefreshToken: cred.rt, ClientSecret: "-", UserID: "" }
  const json2 = await postJson(fetchImpl, OAUTH + "/cloudide/api/v3/trae/oauth/ExchangeToken", body, signal)
  return applyResult(cred, json2)
}

async function postJson(fetchImpl, url, body, signal) {
  let response
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", "user-agent": UA, "x-cloudide-token": "" },
      body: JSON.stringify(body), signal, redirect: "error",
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new Error("无法连接 Trae 登录服务，请检查出口网络")
  }
  const text = await response.text()
  try { return JSON.parse(text) } catch { return { __raw: text, __status: response.status } }
}

function applyResult(cred, json) {
  const res = json?.Result ?? json?.result ?? json?.data?.Result ?? json?.data?.result ?? {}
  const at = res.Token ?? res.token ?? res.AccessToken ?? res.accessToken
  if (!at) {
    const meta = json?.ResponseMetadata?.Error ?? json?.error ?? {}
    const code = json?.code ?? res?.code ?? meta.Code ?? meta.code ?? json.__status ?? ""
    const msg = json?.message ?? json?.msg ?? meta.Message ?? meta.message ?? json?.__raw ?? ""
    if (/20405|20403|040038/.test(String(code) + String(msg))) {
      const err = new Error("上游要求设备证明（" + String(code) + "）")
      err.proof = true
      throw err
    }
    if (/201/.test(String(code))) throw new Error("需重新登录：refreshToken 已失效或被轮换（" + String(code) + "），请在面板重新登录该账号")
    throw new Error("换票失败：" + String(code) + " " + String(msg).slice(0, 160))
  }
  let exp = Number(res.TokenExpireAt ?? res.tokenExpireAt ?? 0)
  if (exp > 1e12) exp = Math.floor(exp / 1000)
  exp = exp > 0 ? exp * 1000 : Date.now() + 5 * 60000
  const fresh = res.RefreshToken ?? res.refreshToken
  if (fresh && fresh !== cred.rt) cred.rt = fresh
  const id = sid(cred)
  CACHE.set(id, { at, exp, rt: cred.rt })
  writeStore(id, { rt: cred.rt, at, exp, updatedAt: Date.now() })
  return at
}

async function exchangeV3(cred, fetchImpl, signal) {
  const key = await importKey(cred.key)
  const ts = Math.floor(Date.now() / 1000)
  const nonce = hex(16)
  const msg = ["POST", "/trae/api/v3/oauth/ExchangeToken", CLIENT_ID, cred.rt, String(ts), nonce].join("\n")
  const sig = derToP1363(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(msg)))
  const body = {
    ClientID: CLIENT_ID,
    RefreshToken: cred.rt,
    DeviceID: cred.device,
    PlatformCode: "IDE_PC",
    DeviceProof: { Signature: b64(sig), Timestamp: ts, Nonce: nonce },
  }
  return applyResult(cred, await postJson(fetchImpl, EXCHANGE, body, signal))
}
