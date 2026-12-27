import { b64, utf8 } from "./util.mjs"

const BASE_KEY = Uint8Array.from(
  "6195f24ca4d430f8a4833de7db8dac37d148a084e7464a351ffa68585c16b955".match(/../g), h => parseInt(h, 16)
)

// AES-256-GCM 封装请求体：前 8 字节密钥异或随机 salt，AAD = 十进制时间戳。
export async function sealBody(body) {
  const ts = String(Math.floor(Date.now() / 1000))
  const salt = new Uint8Array(8)
  crypto.getRandomValues(salt)
  const key = new Uint8Array(BASE_KEY)
  for (let i = 0; i < 8; i++) key[i] ^= salt[i]
  const nonce = new Uint8Array(12)
  crypto.getRandomValues(nonce)
  const ck = await crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["encrypt"])
  const pt = utf8(JSON.stringify(body))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: utf8(ts) }, ck, pt))
  const out = new Uint8Array(12 + ct.length)
  out.set(nonce); out.set(ct, 12)
  return {
    payload: b64(out),
    pin: Array.from(salt, b => b.toString(16).padStart(2, "0")).join(""),
    ts,
  }
}
