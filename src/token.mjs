import { CLIENT_ID, CLIENT_IDS, OAUTH, UA } from "./catalog.mjs"
import { hex, b64, utf8, derToP1363 } from "./util.mjs"
import { importKey, newIdentity } from "./identity.mjs"
import fs from "node:fs"
import { createHash, createPrivateKey, createPublicKey } from "node:crypto"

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
// 盘上存的是 rotation 后的票和设备身份；设备身份必须跟着票一起复用，
// 否则每次换票都换设备，服务器会认为票被盗用。
function applySaved(cred, saved) {
  if (!saved) return
  if (saved.rt) cred.rt = saved.rt
  if (saved.device) cred.device = saved.device
  if (saved.machine) cred.machine = saved.machine
  if (saved.key) cred.key = saved.key
  if (saved.pub) cred.pub = saved.pub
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
    applySaved(cred, saved)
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
      applySaved(cred, cur)
      if (cur.at && Number(cur.exp) > Date.now() + 60000) {
        CACHE.set(id, { at: cur.at, exp: Number(cur.exp), rt: cred.rt })
        return cur.at
      }
    }
    try {
      return await exchange(cred, fetchImpl, signal, id)
    } catch (e) {
      // refreshToken 已被并发轮换：用盘上最新的票重试一次
      const last = readStore(id)
      if (last?.rt && last.rt !== cred.rt) {
        applySaved(cred, last)
        try { return await exchange(cred, fetchImpl, signal, id) } catch (e2) { e = e2 }
      }
      // 换票彻底失败：回调带回的 userJwt 若未过期就先顶上（官方同样会先用页面令牌）
      if (cred.at && Number(cred.exp || 0) > Date.now() + 60000) return cred.at
      throw e
    }
  }).finally(() => INFLIGHT.delete(id))
  INFLIGHT.set(id, job)
  return job
}

export async function exchange(cred, fetchImpl, signal, id) {
  if (!cred.key) return legacyExchange(cred, fetchImpl, signal, id)
  // 官方 boundExchange 会拿同一个 refreshToken 依次试 SOLO(0.1.64) 和 IDE(3.99) 两个身份，
  // 任意一个通过即可；票绑定的是哪个 client，就由哪个身份换出来。
  let last = null
  for (const lane of CLIENT_IDS) {
    try {
      return await exchangeV3(cred, fetchImpl, signal, id, lane)
    } catch (e) {
      last = e
      if (e.proof) {
        // 设备证明被拒（20405/20403）：不要退回 /cloudide/ 旧接口（会回 20101 误导人）。
        // 换一套新设备身份重签一次（官方同样会重绑），再试同一身份。
        Object.assign(cred, await newIdentity())
        try { return await exchangeV3(cred, fetchImpl, signal, id, lane) } catch (e2) { last = e2 }
      }
      // 20101 / 客户端不匹配：继续换下一个身份
    }
  }
  throw last
}

async function legacyExchange(cred, fetchImpl, signal, id) {
  const body = { ClientID: CLIENT_ID, RefreshToken: cred.rt, ClientSecret: "-", UserID: "" }
  const json2 = await postJson(fetchImpl, OAUTH + "/cloudide/api/v3/trae/oauth/ExchangeToken", body, signal)
  return applyResult(cred, json2, id)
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

function applyResult(cred, json, id) {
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
    if (/201/.test(String(code))) {
      const err = new Error("需重新登录：refreshToken 已失效或被轮换（" + String(code) + "），请在面板重新登录该账号")
      err.stale = true
      throw err
    }
    throw new Error("换票失败：" + String(code) + " " + String(msg).slice(0, 160))
  }
  let exp = Number(res.TokenExpireAt ?? res.tokenExpireAt ?? 0)
  if (exp > 1e12) exp = Math.floor(exp / 1000)
  exp = exp > 0 ? exp * 1000 : Date.now() + 5 * 60000
  const fresh = res.RefreshToken ?? res.refreshToken
  if (fresh && fresh !== cred.rt) cred.rt = fresh
  cred.at = at
  cred.exp = exp
  const key = id || sid(cred)
  CACHE.set(key, { at, exp, rt: cred.rt })
  writeStore(key, {
    rt: cred.rt, at, exp, updatedAt: Date.now(),
    device: cred.device, machine: cred.machine, key: cred.key, pub: cred.pub,
  })
  return at
}

// Trae CN 的 RefreshToken 只能通过带设备证明的 ExchangeToken 续期。
// 请求体必须和官方一致：ClientSecret + DeviceInfo（含 DevicePublicKey/MachineID）+ IDEVersion，
// 只发 ClientID/RefreshToken/DeviceID/PlatformCode 会被回 401 20405 "Device proof required"。
function pubOf(cred) {
  const p = String(cred.pub || "")
  if (p.includes("BEGIN PUBLIC KEY")) return p
  if (p) {
    const s = p.replace(/\s+/g, "").replace(/(.{64})/g, "$1\n").trim()
    return "-----BEGIN PUBLIC KEY-----\n" + s + "\n-----END PUBLIC KEY-----\n"
  }
  if (cred.key) {
    try {
      const raw = String(cred.key)
      const k = raw.includes("BEGIN")
        ? createPrivateKey({ key: raw, format: "pem", type: "pkcs8" })
        : createPrivateKey({ key: Buffer.from(raw, "base64"), format: "der", type: "pkcs8" })
      return createPublicKey(k).export({ type: "spki", format: "pem" })
    } catch {}
  }
  return ""
}

async function exchangeV3(cred, fetchImpl, signal, id, lane) {
  const cid = (lane && lane.client) || CLIENT_ID
  const ver = (lane && lane.version) || "0.1.64"
  const plat = (lane && lane.platform) || "SOLO_PC"
  const key = await importKey(cred.key)
  const ts = Math.floor(Date.now() / 1000)
  const nonce = hex(16)
  const msg = ["POST", "/trae/api/v3/oauth/ExchangeToken", cid, cred.rt, String(ts), nonce].join("\n")
  const sig = derToP1363(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(msg)))
  const body = {
    ClientID: cid,
    ClientSecret: "",
    RefreshToken: cred.rt,
    DeviceInfo: {
      DeviceID: cred.device || "",
      MachineID: cred.machine || "",
      PlatformCode: plat,
      DeviceType: "PC",
      DeviceName: "",
      DeviceModel: "",
      ClientVersion: ver,
      DevicePublicKey: pubOf(cred),
      DeviceBrand: "ASUS TUF Gaming A15 FA507RM_FA507RM",
      DeviceCPU: "AMD",
      OSInfo: "Windows",
      OSVersion: "10.0.22631",
    },
    DeviceProof: { Signature: b64(sig), Timestamp: ts, Nonce: nonce },
    IDEVersion: ver,
  }
  return applyResult(cred, await postJson(fetchImpl, EXCHANGE, body, signal), id)
}
