import { AGENT, ID } from "./catalog.mjs"
import { accessToken } from "./token.mjs"

const CACHE = new Map()
const TTL = 5 * 60 * 1000
const FUNCTIONS = ["chat_v3", "solo_work_lite", "solo_agent", "solo_agent_lite", "solo_coder", "builder_v3", "builder"]
const PRIORITY = ["solo_agent", "chat_v3", "solo_agent_lite", "solo_coder", "builder_v3", "builder"]
// 模型列表必须向网关自报客户端版本：不报版本只能拿到 12 个配置。
// 0.1.69 = SOLO 自己，3.4.30 = Trae IDE，各问一遍再合并（官方 ideClient 逻辑）。
const CLIENTS = [
  { version: "0.1.69", code: "20260917" },
  { version: "3.4.30", code: "20261201" },
]
const APP_ID = "6eefa01c-1036-4c7e-9ca5-d891f63bfcd8"

// 官方 chatModel()：只保留可聊天的条目
function isChat(m) {
  const id = String(m?.config_name || "").trim()
  if (!id) return false
  if (m.usage && m.usage !== "chat_completion") return false
  if (m.config_switch === false) return false
  if (/^custom_model/i.test(id)) return false
  if (m.is_custom_model === true || m?.display_config?.is_custom_model === true) return false
  if (m.is_invisible_to_user === true) return false
  return true
}

// 上下文窗口：官方取 context_window_tokens.dev，再退 max / context_window_size
function contextOf(m) {
  const num = (x) => { const n = Number(x); return isFinite(n) ? n : 0 }
  const cw = m?.context_window_tokens || {}
  if (cw && isFinite(Number(cw.dev)) && Number(cw.dev) > 0) return Math.floor(Number(cw.dev))
  const cs = m?.context_window_size || {}
  const mx = cs?.max
  if (Array.isArray(mx) && mx.length) return Math.floor(num(mx[0]))
  if (mx != null && isFinite(Number(mx))) return Math.floor(Number(mx))
  if (cw && cw.max != null) return Math.floor(num(cw.max))
  return Math.floor(num(m?.prompt_max_tokens || m?.max_window || m?.max_tokens || 0))
}

// Max 模式：display_config.max_mode=true 且 context_window_tokens.max 更大时，
// 官方会额外列出一个 <id>-max 型号（1M 窗口），这也是官方能显示 60 个的原因。
function maxOf(m) {
  const cw = m?.context_window_tokens || {}
  const mx = Number(cw.max || 0)
  if (!isFinite(mx) || mx <= 0) return 0
  if (m?.display_config?.max_mode !== true) return 0
  return Math.floor(mx)
}

function labelOf(m, id) {
  const dc = m?.display_config || {}
  return String(dc.display_name || dc.display_model_name || m?.display_name || m?.display_model_name || id)
}

function multimodalOf(m) {
  if (typeof m?.multimodal === "boolean") return m.multimodal
  if (typeof m?.display_config?.multimodal === "boolean") return m.display_config.multimodal
  return undefined
}

export function extractModels(json) {
  const groups = Array.isArray(json) ? [...json]
    : (Array.isArray(json?.function_configs) ? [...json.function_configs]
      : (Array.isArray(json?.data?.function_configs) ? [...json.data.function_configs] : []))
  const rank = (fn) => { const i = PRIORITY.indexOf(fn); return i < 0 ? PRIORITY.length : i }
  groups.sort((a, b) => rank(a?.function) - rank(b?.function))
  const out = new Map()
  for (const group of groups) {
    const fn = group?.function || ""
    for (const m of toList(group?.config_info_list)) {
      if (!isChat(m)) continue
      const id = String(m.config_name).trim()
      const key = id.toLowerCase()
      if (out.has(key)) continue
      const image = multimodalOf(m)
      const item = {
        id, name: labelOf(m, id), object: "model", owned_by: "trae-" + fn, function: fn,
        context: contextOf(m),
      }
      if (image !== undefined) item.image = image
      out.set(key, item)
      const maxWindow = maxOf(m)
      if (maxWindow > (item.context || 0) && !out.has(key + "-max")) {
        out.set(key + "-max", { ...item, id: id + "-max", name: item.name + " (Max)", context: maxWindow })
      }
    }
  }
  return [...out.values()]
}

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

export async function fetchModels(cred, fetchImpl, signal) {
  const hit = CACHE.get(cred.rt)
  if (hit && Date.now() - hit.at < TTL) return hit.models
  const token = await accessToken(cred, fetchImpl, signal)
  const body = JSON.stringify({
    functions: FUNCTIONS, agent_type: "",
    current_config_info: { config_name: "", is_custom_model: false },
    mode_type: 0, access_type: 0, ab_force_vids: "", ab_autotest_advanced_mode: 0,
    show_custom_model: true,
  })
  const headers = (c) => ({
    "content-type": "application/json",
    authorization: "Bearer " + token,
    "x-ide-token": token,
    "x-cloudide-token": token,
    ...(cred.uid ? { "x-uid": String(cred.uid) } : {}),
    "x-app-id": APP_ID,
    "x-app-version": c.version,
    "x-app-version-code": c.code,
    "x-ide-version": c.version,
    "x-ide-version-code": c.code,
    "x-ide-version-type": "stable",
    "x-device-id": cred.device || "",
    "x-machine-id": cred.machine || "",
    "x-device-cpu": "AMD",
    "x-device-brand": "ASUS TUF Gaming A15 FA507RM_FA507RM",
    "x-device-type": "windows",
    "x-os-version": "Windows 10",
    "x-system-type": "Windows",
    "x-request-id": "req_" + Math.random().toString(16).slice(2),
  })
  const groups = []
  let lastError = null
  for (const c of CLIENTS) {
    try {
      const response = await fetchImpl(AGENT + "/api/ide/v1/batch_get_detail_param", {
        method: "POST", headers: headers(c), body, signal, redirect: "error",
      })
      if (!response.ok) {
        await response.body?.cancel()
        lastError = new Error("模型目录请求失败 HTTP " + response.status)
        continue
      }
      const json = await response.json()
      const list = Array.isArray(json?.function_configs) ? json.function_configs
        : (Array.isArray(json?.data?.function_configs) ? json.data.function_configs : [])
      if (list.length) groups.push(...list)
    } catch (e) {
      if (signal?.aborted) throw e
      lastError = e
    }
  }
  if (!groups.length) throw lastError || new Error("模型目录为空")
  const models = extractModels(groups)
  if (!models.length) throw lastError || new Error("模型目录为空")
  CACHE.set(cred.rt, { at: Date.now(), models })
  return models
}

export function cachedModels(rt) {
  return CACHE.get(rt)?.models || null
}
