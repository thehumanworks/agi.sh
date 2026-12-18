import { ASK_OPERATIONS, ASK_STATES, ASK_TRANSITIONS, isFinalState } from "@agi/protocol";
import { expect, test } from "vitest";
import { type AskCommand, type AskSnapshot, transition } from "../src/index.ts";

function snapshot(state: AskSnapshot["state"]): AskSnapshot {
  return { state, responseKey: state === "answered" ? "key-stored" : null };
}

function command(operation: (typeof ASK_OPERATIONS)[number], key = "key-new"): AskCommand {
  return operation === "answer" ? { operation, idempotencyKey: key } : { operation };
}

test("every state and operation pair behaves as the table says", () => {
  for (const state of ASK_STATES) {
    for (const operation of ASK_OPERATIONS) {
      const row = ASK_TRANSITIONS.find((t) => t.from === state && t.operation === operation);
      const step = transition(snapshot(state), command(operation));
      if (row === undefined) {
        expect(step.outcome, `${operation} on ${state}`).not.toBe("applied");
        expect(step.next, `${operation} on ${state}`).toEqual(snapshot(state));
        expect(step.effects, `${operation} on ${state}`).toEqual([]);
      } else {
        expect(step.outcome, `${operation} on ${state}`).toBe("applied");
        expect(step.next.state, `${operation} on ${state}`).toBe(row.to);
      }
    }
  }
});

test("the table only leaves the open state, and only for final states", () => {
  for (const row of ASK_TRANSITIONS) {
    expect(isFinalState(row.from)).toBe(false);
    expect(isFinalState(row.to)).toBe(true);
  }
  // Each operation has one destination, which is what makes a replay well defined.
  for (const operation of ASK_OPERATIONS) {
    expect(
      new Set(ASK_TRANSITIONS.filter((t) => t.operation === operation).map((t) => t.to)).size,
    ).toBe(1);
  }
});

test("an answer stores the response and appends the event together", () => {
  const step = transition(snapshot("open"), command("answer", "key-1"));
  expect(step.effects).toEqual([
    { kind: "store_response", idempotencyKey: "key-1" },
    { kind: "append_event", outcome: "answered" },
  ]);
  expect(step.next).toEqual({ state: "answered", responseKey: "key-1" });
});

test("a repeated answer with the same key is a replay, with another key a rejection", () => {
  expect(transition(snapshot("answered"), command("answer", "key-stored")).outcome).toBe(
    "replayed",
  );
  expect(transition(snapshot("answered"), command("answer", "key-other")).outcome).toBe("rejected");
});
