import { AGENT, ID } from "./catalog.mjs"
import { accessToken } from "./token.mjs"

const CACHE = new Map()
const TTL = 5 * 60 * 1000

const FUNCTIONS = ["builder", "builder_v3", "chat_v3", "code_reviewer", "code_review_summary", "refactor", "solo_agent"]
const PRIORITY = ["solo_agent", "chat_v3", "builder", "builder_v3"]
const INTERNAL_EXACT = ["Doubao_1_6", "doubao_1_6", "aquila", "sagitta"]
const INTERNAL_PREFIX = ["custom_model", "search_agent", "fast_apply", "input_optimization", "explore", "file_search", "browser_use", "agnes", "summary", "commit"]
const VISIBLE_MAX_MIN = 250000

function isInternal(name) {
  if (INTERNAL_EXACT.includes(name)) return true
  return INTERNAL_PREFIX.some(p => name.startsWith(p))
}
const SKIP = new Set([
  "summary", "title_generation", "fast_apply", "fast_apply_new", "input_optimization",
  "custom_model_placeholder", "multimodal_image_kimi-k2.5", "context_selection",
])

// config_info_list 是 Python 字面量字符串（单引号 / True / False / None）
export function pyLiteral(src) {
  let i = 0
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++ }
  function value() {
    ws()
    const c = src[i]
    if (c === "{") return object()
    if (c === "[") return array()
    if (c === "'" || c === '"') return str()
    if (src.startsWith("True", i)) { i += 4; return true }
    if (src.startsWith("False", i)) { i += 5; return false }
    if (src.startsWith("None", i)) { i += 4; return null }
    const m = /^[-+0-9.eE]+/.exec(src.slice(i))
    if (!m) throw new Error("无法解析字面量，位置 " + i)
    i += m[0].length
    return Number(m[0])
  }
  function str() {
    const quote = src[i++]
    let out = ""
    while (i < src.length && src[i] !== quote) {
      if (src[i] === "\\") {
        const n = src[i + 1]
        i += 2
        if (n === "n") out += "\n"
        else if (n === "t") out += "\t"
        else if (n === "u") { out += String.fromCharCode(parseInt(src.substr(i, 4), 16)); i += 4 }
        else out += n
      } else out += src[i++]
    }
    i++
    return out
  }
  function object() {
    i++
    const out = {}
    ws()
    if (src[i] === "}") { i++; return out }
    for (;;) {
      ws()
      const k = src[i] === "'" || src[i] === '"' ? str() : (() => { const m = /^[^:,\s]+/.exec(src.slice(i)); i += m[0].length; return m[0] })()
      ws(); i++ // :
      out[k] = value()
      ws()
      if (src[i] === ",") { i++; continue }
      if (src[i] === "}") { i++; return out }
      throw new Error("对象解析失败，位置 " + i)
    }
  }
  function array() {
    i++
    const out = []
    ws()
    if (src[i] === "]") { i++; return out }
    for (;;) {
      out.push(value())
      ws()
      if (src[i] === ",") { i++; continue }
      if (src[i] === "]") { i++; return out }
      throw new Error("数组解析失败，位置 " + i)
    }
  }
  return value()
}

function toList(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw !== "string" || !raw.trim()) return []
  try { return JSON.parse(raw) } catch { /* 继续用字面量解析 */ }
  try { return pyLiteral(raw) } catch { return [] }
}

export function extractModels(json) {
  const funcs = Array.isArray(json?.function_configs) ? [...json.function_configs] : []
  const rank = (fn) => { const i = PRIORITY.indexOf(fn); return i < 0 ? PRIORITY.length : i }
  funcs.sort((a, b) => rank(a?.function) - rank(b?.function))
  const out = new Map()
  for (const group of funcs) {
    const fn = group?.function || ""
    for (const m of toList(group?.config_info_list)) {
      const id = String(m?.config_name || "").trim()
      if (!id) continue
      if (isInternal(id) || id.toLowerCase().includes("_advisor")) continue
      if (m.config_switch === false || m.is_invisible_to_user === true) continue
      const maxWindow = Number(m.max_window ?? m.max_tokens ?? m.max_context ?? 0)
      if (!(maxWindow >= VISIBLE_MAX_MIN)) continue
      const label = m?.display_config?.display_name || m?.display_config?.display_model_name || ""
      if (!label) continue
      const key = id.toLowerCase()
      if (out.has(key)) continue
      out.set(key, {
        id, name: String(label), object: "model", owned_by: "trae-" + fn, function: fn,
        context: maxWindow, image: m.supports_images === true, reasoning: m.reasoning === true,
      })
    }
  }
  return [...out.values()]
}

export async function fetchModels(cred, fetchImpl, signal) {
  const hit = CACHE.get(cred.rt)
  if (hit && Date.now() - hit.at < TTL) return hit.models
  const token = await accessToken(cred, fetchImpl, signal)
  const response = await fetchImpl(AGENT + "/api/ide/v1/batch_get_detail_param", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
      "x-ide-token": token,
      "user-agent": "TraeClient/TTNet",
      "x-app-id": "6eefa01c-1036-4c7e-9ca5-d891f63bfcd8",
      ...(cred.uid ? { "x-uid": String(cred.uid) } : {}),
      "x-device-id": cred.device || "",
      "x-machine-id": cred.machine || "",
      "x-request-id": "req_" + Math.random().toString(16).slice(2),
    },
    body: JSON.stringify({
      functions: FUNCTIONS, agent_type: "solo_agent",
      current_config_info: { config_name: "", is_custom_model: false },
      mode_type: 0, access_type: 0, ab_force_vids: "", ab_autotest_advanced_mode: 0,
      show_custom_model: true,
    }),
    signal, redirect: "error",
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error("模型目录请求失败 HTTP " + response.status)
  }
  const json = await response.json()
  const models = extractModels(json)
  if (!models.length) throw new Error("模型目录为空")
  CACHE.set(cred.rt, { at: Date.now(), models })
  return models
}

export function cachedModels(rt) {
  return CACHE.get(rt)?.models || null
}
