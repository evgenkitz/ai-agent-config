import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal, Show } from "solid-js"
import { Speed } from "./rpc.js"

// Live estimates while streaming: tokens are not known yet, so approximate with ~4 chars per token.
const CHARS_PER_TOKEN = 4

type StepState = {
  messageID: string
  started: number // ms since epoch, from session.step.started
  firstToken?: number // ms since epoch, from session.step.first-token
  chars: number // streamed characters so far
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
    void speed.latest({}).then(applyExact).catch(() => {})

    const offStarted = context.data.on("session.step.started", (event) => {
      const { sessionID, assistantMessageID, started } = event.data
      setLatest(sessionID)
      mutateSteps((draft) => {
        draft[sessionID] = { messageID: assistantMessageID, started, chars: 0 }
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
        step.finished = true
      })
    })

    const offFailed = context.data.on("session.step.failed", (event) => {
      const { sessionID, assistantMessageID } = event.data
      mutateSteps((draft) => {
        const step = draft[sessionID]
        if (!step || step.messageID !== assistantMessageID || step.finished) return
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
        if (!state.finished) {
          const seconds = (now() - state.firstToken) / 1000
          const gen = seconds > 0 ? state.chars / CHARS_PER_TOKEN / seconds : 0
          return `⚡ gen ${gen.toFixed(1)} t/s`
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
          if (parts.length > 0) return parts.join(" · ")
        }
        // A step that never produced a first token has no generation speed to show.
        if (state.gen === undefined) return undefined
        const parts = [`⚡ gen ${state.gen.toFixed(1)} t/s`]
        if (state.prefill !== undefined) parts.push(`pf ${Math.round(state.prefill)} t/s`)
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
      clearInterval(timer)
      offStarted()
      offFirstToken()
      offText()
      offReasoning()
      offToolInput()
      offEnded()
      offFailed()
      unsubscribe()
      offHome()
      offPrompt()
    }
  },
})
