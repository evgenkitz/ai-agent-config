import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, Show } from "solid-js"
import { Speed } from "./rpc.js"

// Live estimates while streaming: tokens are not known yet, so approximate with ~4 chars per token.
const CHARS_PER_TOKEN = 4

// Compact reasoning count: exact below 1000, then K with one decimal, then whole K.
const formatReasonCount = (n: number): string => {
  if (n < 1000) return String(n)
  const k = n / 1000
  if (k < 9.95) return `${k.toFixed(1)}K`
  return `${Math.round(k)}K`
}

type StepState = {
  messageID: string
  started: number // ms since epoch, from session.step.started
  firstToken?: number // ms since epoch, from session.step.first-token
  chars: number // streamed characters so far
  reasonChars: number // reasoning characters streamed so far
  reasonTokens?: number // exact reasoning tokens: live from server events, final from session.step.ended
  gen?: number // generation tokens/s computed from step events
  prefill?: number // prefill tokens/s computed from step events
  finished?: boolean
}

type Exact = {
  available?: boolean
  promptPerSecond?: number
  predictedPerSecond?: number
  draftAccepted?: number
  draftTotal?: number
  updatedAt?: number
}

export default Plugin.define({
  id: "speed-status.tui",
  setup(context) {
    // Per-session live state driven by harness events.
    const [steps, mutateSteps] = context.storage.memory<Record<string, StepState>>("steps", { initial: {} })
    const [latest, setLatest] = createSignal<string | undefined>(undefined)
    // Ticks so elapsed-time and live estimates keep updating between events.
    const [now, setNow] = createSignal(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 500)

    // Exact timings from the server-side plugin (native llama-server timings when available).
    const [exact, setExact] = createSignal<Exact | undefined>(undefined)
    const speed = context.client.rpc(Speed)
    const applyExact = (timing: Exact) => {
      if (timing?.available) setExact(timing)
    }
    const unsubscribe = speed.events.on("timing", (event) => applyExact(event.data))
    // Live reasoning-token count while the reasoning phase streams (seppia reports a
    // per-chunk generated-token counter; the server plugin forwards it, throttled).
    const unsubscribeReasoning = speed.events.on("reasoning", (event) => {
      const { sessionID, tokens, updatedAt } = event.data
      mutateSteps((draft) => {
        const step = draft[sessionID]
        if (!step || step.finished) return
        // Ignore updates that belong to an earlier step of the same session.
        if (updatedAt !== undefined && updatedAt < step.started) return
        step.reasonTokens = tokens
      })
    })
    // The server plugin registers its RPC asynchronously; at TUI start the method
    // may not exist yet, so poll with backoff instead of failing once.
    let disposed = false
    void (async () => {
      for (let attempt = 0; attempt < 7 && !disposed; attempt++) {
        // Give the server plugin a moment to register before the first poll.
        await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 300 : Math.min(500 * attempt, 2000)))
        if (disposed) return
        try {
          const timing = await speed.latest({})
          if (!disposed) applyExact(timing)
          return
        } catch {
          // Method not registered yet; poll again.
        }
      }
    })()

    const offStarted = context.data.on("session.step.started", (event) => {
      const { sessionID, assistantMessageID, started } = event.data
      setLatest(sessionID)
      mutateSteps((draft) => {
        draft[sessionID] = { messageID: assistantMessageID, started, chars: 0, reasonChars: 0 }
      })
    })

    const offFirstToken = context.data.on("session.step.first-token", (event) => {
      const { sessionID, assistantMessageID } = event.data
      mutateSteps((draft) => {
        const step = draft[sessionID]
        if (!step || step.messageID !== assistantMessageID || step.firstToken !== undefined) return
        step.firstToken = event.created
      })
    })

    const countDeltas = (type: "session.text.delta" | "session.reasoning.delta" | "session.tool.input.delta") =>
      context.data.on(type, (event) => {
        const { sessionID, assistantMessageID, delta } = event.data
        mutateSteps((draft) => {
          const step = draft[sessionID]
          if (!step || step.messageID !== assistantMessageID || step.finished) return
          step.chars += delta.length
          if (type === "session.reasoning.delta") step.reasonChars += delta.length
        })
      })
    const offText = countDeltas("session.text.delta")
    const offReasoning = countDeltas("session.reasoning.delta")
    const offToolInput = countDeltas("session.tool.input.delta")

    const offEnded = context.data.on("session.step.ended", (event) => {
      const { sessionID, assistantMessageID, tokens } = event.data
      const end = event.created
      const out = tokens.output + tokens.reasoning
      mutateSteps((draft) => {
        const step = draft[sessionID]
        if (!step || step.messageID !== assistantMessageID) return
        const genMs = step.firstToken ? end - step.firstToken : 0
        const pfMs = step.firstToken ? step.firstToken - step.started : 0
        step.gen = genMs > 0 ? (out / genMs) * 1000 : undefined
        step.prefill = pfMs > 0 && tokens.input > 0 ? (tokens.input / pfMs) * 1000 : undefined
        if (tokens.reasoning !== undefined) step.reasonTokens = tokens.reasoning
        step.finished = true
      })
    })

    const offFailed = context.data.on("session.step.failed", (event) => {
      const { sessionID, assistantMessageID, tokens } = event.data
      mutateSteps((draft) => {
        const step = draft[sessionID]
        if (!step || step.messageID !== assistantMessageID || step.finished) return
        if (tokens?.reasoning !== undefined) step.reasonTokens = tokens.reasoning
        step.finished = true
      })
    })

    function renderFor(getSessionID: () => string | undefined) {
      const step = createMemo(() => {
        // Reading `now` re-evaluates while prefilling or streaming.
        now()
        const sessionID = getSessionID()
        return sessionID ? steps[sessionID] : undefined
      })
      const label = createMemo(() => {
        const state = step()
        if (!state) return undefined
        if (!state.firstToken) {
          return `⏳ prefill ${((now() - state.started) / 1000).toFixed(1)}s`
        }
        // Reasoning spend: exact count while known, rough chars estimate otherwise.
        const reasonTokens = () => {
          const s = state
          return s.reasonTokens ?? (s.reasonChars > 0 ? Math.round(s.reasonChars / CHARS_PER_TOKEN) : 0)
        }
        const reasonPart = () => {
          const n = reasonTokens()
          return n > 0 ? `🧠 ${formatReasonCount(n)}` : undefined
        }
        if (!state.finished) {
          const seconds = (now() - state.firstToken) / 1000
          const gen = seconds > 0 ? state.chars / CHARS_PER_TOKEN / seconds : 0
          let text = `⚡ gen ${gen.toFixed(1)} t/s`
          const reason = reasonPart()
          if (reason) text += ` · ${reason}`
          return text
        }
        // Prefer the server's exact timings when they belong to this step.
        const ex = exact()
        const fresh = ex !== undefined && ex.updatedAt !== undefined && state.started !== undefined && ex.updatedAt >= state.started
        if (fresh) {
          const parts: string[] = []
          if (ex.predictedPerSecond !== undefined) parts.push(`⚡ gen ${ex.predictedPerSecond.toFixed(1)} t/s`)
          if (ex.promptPerSecond !== undefined) parts.push(`pf ${Math.round(ex.promptPerSecond)} t/s`)
          if (ex.draftAccepted !== undefined && ex.draftTotal) {
            parts.push(`acc ${Math.round((ex.draftAccepted / ex.draftTotal) * 100)}%`)
          }
          const reason = reasonPart()
          if (reason) parts.push(reason)
          if (parts.length > 0) return parts.join(" · ")
        }
        // A step that never produced a first token has no generation speed to show.
        if (state.gen === undefined) return undefined
        const parts = [`⚡ gen ${state.gen.toFixed(1)} t/s`]
        if (state.prefill !== undefined) parts.push(`pf ${Math.round(state.prefill)} t/s`)
        const reason = reasonPart()
        if (reason) parts.push(reason)
        return parts.join(" · ")
      })
      return (
        <Show when={label()}>
          {(value) => (
            <box flexShrink={0}>
              <text fg={context.theme.text.muted}>{value()}</text>
            </box>
          )}
        </Show>
      )
    }

    // Welcome screen: show the most recent step across sessions.
    const offHome = context.ui.slot({
      append: "home.footer.status",
      render: () => renderFor(() => latest()),
    })
    // Session prompt footer: prefer the current session, fall back to the latest step.
    const offPrompt = context.ui.slot({
      append: "prompt.footer.status",
      render: (input: { sessionID?: string }) => renderFor(() => input.sessionID ?? latest()),
    })

    return () => {
      disposed = true
      clearInterval(timer)
      offStarted()
      offFirstToken()
      offText()
      offReasoning()
      offToolInput()
      offEnded()
      offFailed()
      unsubscribe()
      unsubscribeReasoning()
      offHome()
      offPrompt()
    }
  },
})
