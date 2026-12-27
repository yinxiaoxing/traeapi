import { createProvider } from "./src/provider.mjs"

export async function TraeapiPlugin(input = {}) {
  return createProvider(fetch)
}
