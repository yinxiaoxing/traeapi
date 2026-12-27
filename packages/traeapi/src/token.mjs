import { CLIENT_ID, OAUTH, UA } from "./catalog.mjs"
import { hex, b64, utf8, derToP1363 } from "./util.mjs"
import { importKey } from "./identity.mjs"

const CACHE = new Map()
const EXCHANGE = OAUTH + "/trae/api/v3/oauth/ExchangeToken"

export async function accessToken(cred, fetchImpl, signal) {
  const hit = CACHE.get(cred.rt)
  if (hit && hit.exp > Date.now() + 60000) return hit.at
  return exchange(cred, fetchImpl, signal)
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
    throw new Error("换票失败：" + String(code) + " " + String(msg).slice(0, 160))
  }
  let exp = Number(res.TokenExpireAt ?? res.tokenExpireAt ?? 0)
  if (exp > 1e12) exp = Math.floor(exp / 1000)
  exp = exp > 0 ? exp * 1000 : Date.now() + 5 * 60000
  const fresh = res.RefreshToken ?? res.refreshToken
  if (fresh && fresh !== cred.rt) cred.rt = fresh
  CACHE.set(cred.rt, { at, exp })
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
