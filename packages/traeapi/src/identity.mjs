import { hex, digits, b64, b64d } from "./util.mjs"

export async function newIdentity() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))
  return {
    device: digits(15),
    machine: hex(16),
    key: b64(pkcs8),
  }
}

export async function importKey(pkcs8b64) {
  return crypto.subtle.importKey("pkcs8", b64d(pkcs8b64), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"])
}
