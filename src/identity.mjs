import { hex, digits, b64, b64d } from "./util.mjs"

function pem(der) {
  const s = b64(der).replace(/(.{64})/g, "$1\n").trim()
  return "-----BEGIN PUBLIC KEY-----\n" + s + "\n-----END PUBLIC KEY-----\n"
}

export async function newIdentity() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey))
  return {
    device: digits(15),
    machine: hex(16),
    key: b64(pkcs8),
    // DeviceInfo.DevicePublicKey 必须是 PEM 的 SPKI，官方就是直接塞公钥 PEM
    pub: pem(spki),
  }
}

function derOf(key) {
  const s = String(key || "")
  if (s.includes("BEGIN")) return b64d(s.replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""))
  return b64d(s)
}

export async function importKey(pkcs8b64) {
  return crypto.subtle.importKey("pkcs8", derOf(pkcs8b64), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"])
}
