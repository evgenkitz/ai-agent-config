import { Plugin } from "@opencode/plugin"
import { Speed } from "./rpc.js"

type Timing = {
  available: boolean
  promptPerSecond?: number
  predictedPerSecond?: number
  promptTokens?: number
  predictedTokens?: number
  draftAccepted?: number
  draftTotal?: number
  updatedAt?: number
}

// RPC validation rejects explicit undefined values, so build results without those keys.
function clean(timing: Timing): Timing {
  const out: Timing = { available: true, updatedAt: timing.updatedAt }
  const keys = ["promptPerSecond", "predictedPerSecond", "promptTokens", "predictedTokens", "draftAccepted", "draftTotal"] as const
  for (const key of keys) {
    const value = timing[key]
    if (value !== undefined) out[key] = value
  }
  return out
}

// Prefer the server's own timings when present; otherwise measure from the stream.
function nativeTiming(obj: unknown): Timing | null {
  const t = (obj as { timings?: Record<string, unknown> } | null)?.timings
  if (!t || typeof t !== "object") return null
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined)
  const promptPerSecond = num(t.prompt_per_second)
  const predictedPerSecond = num(t.predicted_per_second)
  if (promptPerSecond === undefined && predictedPerSecond === undefined) return null
  return clean({
    available: true,
    promptPerSecond,
    predictedPerSecond,
    promptTokens: num(t.prompt_n),
    predictedTokens: num(t.predicted_n),
    draftAccepted: num(t.draft_n_accepted),
    draftTotal: num(t.draft_n),
    updatedAt: Date.now(),
  })
}

async function measure(response: Response, start: number): Promise<Timing | null> {
  const contentType = response.headers.get("content-type") ?? ""
  let native: Timing | null = null
  let promptTokens: number | undefined
  let cachedTokens = 0
  let completionTokens: number | undefined
  let firstContent: number | undefined
  let lastContent: number | undefined
  let chunks = 0

  const handle = (obj: unknown) => {
    if (!native) native = nativeTiming(obj)
    const o = obj as {
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; prompt_tokens_details?: { cached_tokens?: unknown } }
      choices?: Array<{ delta?: { content?: unknown; reasoning_content?: unknown } }>
    }
    if (o.usage && Array.isArray(o.choices) && o.choices.length === 0) {
      if (typeof o.usage.prompt_tokens === "number") promptTokens = o.usage.prompt_tokens
      if (typeof o.usage.completion_tokens === "number") completionTokens = o.usage.completion_tokens
      if (typeof o.usage.prompt_tokens_details?.cached_tokens === "number") cachedTokens = o.usage.prompt_tokens_details.cached_tokens
    }
    const delta = o.choices?.[0]?.delta
    const hasContent =
      (typeof delta?.content === "string" && delta.content.length > 0) ||
      (typeof delta?.reasoning_content === "string" && delta.reasoning_content.length > 0)
    if (hasContent) {
      const now = Date.now()
      if (firstContent === undefined) firstContent = now
      lastContent = now
      chunks++
    }
  }

  if (!contentType.includes("text/event-stream")) {
    try {
      handle(JSON.parse(await response.text()))
    } catch {
      return null
    }
  } else {
    const reader = response.body?.getReader()
    if (!reader) return null
    const decoder = new TextDecoder()
    let buffer = ""
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        if (!line.startsWith("data:")) continue
        const payload = line.slice(5).trim()
        if (payload === "[DONE]") continue
        try {
          handle(JSON.parse(payload))
        } catch {
          // partial or malformed chunk; keep scanning
        }
      }
    }
  }

  if (native) return native

  let promptPerSecond: number | undefined
  let predictedPerSecond: number | undefined
  // Cached tokens are reused KV, not processed; llama-server counts only processed tokens.
  const processedTokens = promptTokens !== undefined ? promptTokens - cachedTokens : undefined
  if (processedTokens !== undefined && processedTokens > 0 && firstContent !== undefined) {
    const prefillMs = firstContent - start
    if (prefillMs > 0) promptPerSecond = processedTokens / (prefillMs / 1000)
  }
  const genTokens = completionTokens ?? chunks
  if (genTokens >= 2 && firstContent !== undefined && lastContent !== undefined) {
    const genMs = lastContent - firstContent
    if (genMs > 0) predictedPerSecond = (genTokens - 1) / (genMs / 1000)
  }
  if (promptPerSecond === undefined && predictedPerSecond === undefined) return null

  return clean({
    available: true,
    promptPerSecond,
    predictedPerSecond,
    promptTokens,
    predictedTokens: genTokens > 0 ? genTokens : undefined,
    updatedAt: Date.now(),
  })
}

export default Plugin.define({
  id: "speed-status.server",
  async setup(ctx) {
    let latest: Timing = { available: false }
    const starts = new Map<string, number>()

    const registration = await ctx.rpc.register(Speed, {
      latest: async () => latest,
    })

    await ctx.session.hook("http.request", (event) => {
      const e = event as { sessionID?: string; kind?: string }
      const key = `${e.sessionID}:${e.kind}`
      if (starts.size > 64) starts.clear()
      starts.set(key, Date.now())
    })

    await ctx.session.hook("http.response", (event) => {
      const e = event as { sessionID?: string; kind?: string; response?: Response }
      const key = `${e.sessionID}:${e.kind}`
      const start = starts.get(key) ?? Date.now()
      starts.delete(key)
      if (!e.response?.body) return
      // Tee the stream: OpenCode consumes the original, parsing reads the clone.
      const cloned = e.response.clone()
      void measure(cloned, start)
        .then((timing) => {
          if (!timing) return
          latest = timing
          return registration.events.emit("timing", timing)
        })
        .catch(() => {})
    })

    return async () => {
      await registration.dispose()
    }
  },
})