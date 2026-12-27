export function hex(n) {
  const u = new Uint8Array(n)
  crypto.getRandomValues(u)
  return Array.from(u, b => b.toString(16).padStart(2, "0")).join("")
}

export function digits(n) {
  const u = new Uint8Array(n)
  crypto.getRandomValues(u)
  return "1" + Array.from(u, b => String(b % 10)).join("").slice(1)
}

export function b64(bytes) {
  let s = ""
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

export function b64d(str) {
  const bin = atob(str.trim())
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function utf8(str) { return new TextEncoder().encode(str) }

// WebCrypto 的 ECDSA 签名通常是 r||s(64B)；若运行时装返回 DER，则在这里转换。
export function derToP1363(sig) {
  const der = sig instanceof Uint8Array ? sig : new Uint8Array(sig)
  if (der.length === 64) return der
  let i = 0
  if (der[i++] !== 0x30) throw new Error("签名不是 DER")
  let len = der[i++]
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let j = 0; j < n; j++) len = (len << 8) | der[i++]; i += 0 }
  const out = new Uint8Array(64)
  for (let k = 0; k < 2; k++) {
    if (der[i++] !== 0x02) throw new Error("签名不是 DER")
    let l = der[i++]
    if (l & 0x80) { const n = l & 0x7f; l = 0; for (let j = 0; j < n; j++) l = (l << 8) | der[i++] }
    let v = der.slice(i, i + l); i += l
    while (v.length > 32 && v[0] === 0) v = v.slice(1)
    out.set(v, 32 * (k + 1) - v.length)
  }
  return out
}

export function objectId() {
  return Math.floor(Date.now() / 1000).toString(16).padStart(8, "0") + hex(8)
}
