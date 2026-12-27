export const ID = "traeapi"
export const BASE = "https://trae-api-cn.mchost.guru"
export const AGENT = "https://api5-normal.mchost.guru"
// 官方 Trae CN 用的就是 api.trae.cn（不是 .com.cn）；.com.cn 是另一套入口
export const OAUTH = "https://api.trae.cn"
export const CLIENT_ID = "ono9krqynydwx5"
export const IDE_VERSION = "3.3.65"
export const DEVICE_BRAND = "ASUS TUF Gaming A15 FA507RM_FA507RM"
export const CLIENT_IDS = [
  { client: "ono9krqynydwx5", platform: "IDE_PC", version: "3.3.99" },
  { client: "en1oxy7wnw8j9n", platform: "SOLO_PC", version: "0.1.64" },
]
export const UA = "TraeClient/TTNet"

// 冷启动兜底列表（真实列表由 models.mjs 的 batch_get_detail_param 拉取，约 61 个含 Max）
export const MODELS = [
  "doubao-seed-2.2-turbo", "Doubao-Seed-2.1-Turbo", "Doubao-Seed-Code",
  "deepseek-v4.1-flash-1214", "kimi-k3.2-flash", "glm-5.4", "glm-5.3-flash",
  "glm-5.3-flashx", "glm-5.3", "minimax-m4-highspeed", "minimax-m4",
  "deepseek-v4.1-flash", "DeepSeek-V4-Pro-Official", "kimi-k3.1-pro-highspeed",
  "kimi-k3.1-pro", "kimi-k3", "mimo-v2.6-flash", "mimo-v2.6-pro",
  "minimax-m3.1-flash", "minimax-m3", "step-5-preview", "qwen4-max",
  "qwen3.8-flash", "qwen3.8-max", "Doubao-Seed-2.0-Code", "glm-5.1",
  "glm-5v-turbo", "glm-5", "DeepSeek-V4-Flash", "DeepSeek-V4-Pro",
  "kimi-k2.6", "kimi-k2.5", "minimax-m2.7", "qwen-3.6-plus", "qwen-3.5",
  "Doubao-Seed-2.1-Pro", "qwen-3.7-plus", "Kuka-T",
]

export function initialModels() {
  const out = {}
  for (const id of MODELS) out[id] = { name: id, provider: ID }
  return out
}

export function catalog() {
  return MODELS.map(id => ({ id, object: "model", owned_by: "trae-solo" }))
}
