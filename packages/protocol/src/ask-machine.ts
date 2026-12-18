/**
 * The life of an ask (spec 4.2), as data.
 *
 * This table is the single definition of the state machine. The transition
 * function in @agi/core executes it, and formal/tla/AskTable.tla is generated
 * from it, so the model that TLC checks and the code that runs cannot drift.
 */
export const ASK_STATES = ["open", "answered", "expired", "cancelled"] as const;
export type AskState = (typeof ASK_STATES)[number];

export const ASK_OPERATIONS = ["answer", "expire", "cancel"] as const;
export type AskOperation = (typeof ASK_OPERATIONS)[number];

export const ASK_INITIAL_STATE = "open" satisfies AskState;

export interface AskTransition {
  readonly from: AskState;
  readonly operation: AskOperation;
  readonly to: AskState;
}

/** Every move the diagram allows. Anything not listed is refused and changes nothing. */
export const ASK_TRANSITIONS = [
  { from: "open", operation: "answer", to: "answered" },
  { from: "open", operation: "expire", to: "expired" },
  { from: "open", operation: "cancel", to: "cancelled" },
] as const satisfies readonly AskTransition[];

/** The states an ask never leaves (invariant I2). */
export const ASK_FINAL_STATES = ["answered", "expired", "cancelled"] as const;
export type AskFinalState = (typeof ASK_FINAL_STATES)[number];

export function isFinalState(state: AskState): state is AskFinalState {
  return (ASK_FINAL_STATES as readonly AskState[]).includes(state);
}
