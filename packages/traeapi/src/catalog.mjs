export const ID = "traeapi"
export const BASE = "https://trae-api-cn.mchost.guru"
export const AGENT = "https://api5-normal.mchost.guru"
export const OAUTH = "https://api.trae.com.cn"
export const CLIENT_ID = "en1oxy7wnw8j9n"
export const UA = "TraeClient/TTNet"

export const MODELS = [
  "glm-5.3-flash", "glm-5.3", "glm-5.3-max", "Doubao-Seed-2.1-Pro", "Doubao-Seed-Code",
  "kimi-k3-max", "kimi-k3.2-flash", "gpt-6.2-astra", "Deepseek-V4.1flash-261017",
  "minimax-m4", "qwen3.5-max", "glm-4.7-flash",
]

export function initialModels() {
  const out = {}
  for (const id of MODELS) out[id] = { name: id, provider: ID }
  return out
}

export function catalog() {
  return MODELS.map(id => ({ id, object: "model", owned_by: "trae-solo" }))
}
