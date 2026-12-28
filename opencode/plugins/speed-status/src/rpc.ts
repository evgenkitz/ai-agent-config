import { Rpc } from "@opencode/plugin/rpc"

// Shape shared by the latest() method output and the timing event payload.
const timingSchema = {
  type: "object",
  properties: {
    available: { type: "boolean" },
    promptPerSecond: { type: "number" },
    predictedPerSecond: { type: "number" },
    promptTokens: { type: "number" },
    predictedTokens: { type: "number" },
    draftAccepted: { type: "number" },
    draftTotal: { type: "number" },
    updatedAt: { type: "number" },
  },
  required: ["available"],
  additionalProperties: false,
}

// Live reasoning-token count during a streamed response. The server reports a
// running generated-token counter per chunk; while the reasoning phase runs,
// that counter is the reasoning token count. Emitted throttled by the server.
const reasoningSchema = {
  type: "object",
  properties: {
    sessionID: { type: "string" },
    tokens: { type: "number" },
    updatedAt: { type: "number" },
  },
  required: ["sessionID", "tokens"],
  additionalProperties: false,
}

export const Speed = Rpc.define({
  id: "speed-status",
  methods: {
    latest: {
      input: { type: "object", additionalProperties: false },
      output: timingSchema,
    },
  },
  events: {
    timing: { schema: timingSchema },
    reasoning: { schema: reasoningSchema },
  },
})