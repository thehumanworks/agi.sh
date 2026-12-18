import {
  ASK_INITIAL_STATE,
  ASK_TRANSITIONS,
  type AskFinalState,
  type AskOperation,
  type AskState,
  isFinalState,
} from "@agi/protocol";

/** What the kernel needs to know about an ask. */
export interface AskSnapshot {
  readonly state: AskState;
  /** The idempotency key of the stored response. Present exactly when answered (I3). */
  readonly responseKey: string | null;
}

export type AskCommand =
  | { readonly operation: "answer"; readonly idempotencyKey: string }
  | { readonly operation: "expire" }
  | { readonly operation: "cancel" };

/**
 * applied: the ask moved to a final state.
 * replayed: this command already took effect; nothing changes and the caller gets the same result (I7).
 * rejected: the ask is already final for another reason; nothing changes.
 */
export type AskOutcome = "applied" | "replayed" | "rejected";

export type AskEffect =
  | { readonly kind: "store_response"; readonly idempotencyKey: string }
  | { readonly kind: "append_event"; readonly outcome: AskFinalState };

export interface AskStep {
  readonly next: AskSnapshot;
  readonly outcome: AskOutcome;
  /** To be carried out in the same transaction as the state change (I4). */
  readonly effects: readonly AskEffect[];
}

export const NEW_ASK: AskSnapshot = { state: ASK_INITIAL_STATE, responseKey: null };

function targetOf(from: AskState, operation: AskOperation): AskState | undefined {
  return ASK_TRANSITIONS.find((row) => row.from === from && row.operation === operation)?.to;
}

/** The final state an operation leads to, from wherever the table allows it. */
function resultOf(operation: AskOperation): AskState | undefined {
  return ASK_TRANSITIONS.find((row) => row.operation === operation)?.to;
}

/** Apply one command to an ask. Pure: the caller stores the result and performs the effects. */
export function transition(ask: AskSnapshot, command: AskCommand): AskStep {
  const to = targetOf(ask.state, command.operation);

  if (to !== undefined && isFinalState(to)) {
    const effects: AskEffect[] = [];
    if (command.operation === "answer") {
      effects.push({ kind: "store_response", idempotencyKey: command.idempotencyKey });
    }
    effects.push({ kind: "append_event", outcome: to });
    return {
      next: {
        state: to,
        responseKey: command.operation === "answer" ? command.idempotencyKey : null,
      },
      outcome: "applied",
      effects,
    };
  }

  const sameResult = resultOf(command.operation) === ask.state;
  const sameKey = command.operation !== "answer" || command.idempotencyKey === ask.responseKey;
  return { next: ask, outcome: sameResult && sameKey ? "replayed" : "rejected", effects: [] };
}
