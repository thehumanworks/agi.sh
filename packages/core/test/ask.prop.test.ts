import { ASK_STATES, type AskFinalState, type AskState, isFinalState } from "@agi/protocol";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import type { AskCommand, AskOutcome, AskSnapshot, AskStep } from "../src/index.ts";
import { NEW_ASK, transition } from "./subjects.ts";

/** The straightforward reading of spec 4.2 and I7, written without the transition table. */
function expected(ask: AskSnapshot, command: AskCommand): AskOutcome {
  if (ask.state === "open") return "applied";
  if (command.operation === "answer") {
    return ask.state === "answered" && ask.responseKey === command.idempotencyKey
      ? "replayed"
      : "rejected";
  }
  if (command.operation === "cancel") return ask.state === "cancelled" ? "replayed" : "rejected";
  return ask.state === "expired" ? "replayed" : "rejected";
}

interface World {
  ask: AskSnapshot;
  firstFinal: AskFinalState | null;
  storedKeys: string[];
  events: AskFinalState[];
  /** Outcomes each answer key has seen, in order. */
  repliesByKey: Map<string, AskOutcome[]>;
}

function apply(world: World, command: AskCommand): AskStep {
  const before = world.ask;
  const outcome = expected(before, command);
  const step = transition(before, command);

  if (step.outcome !== outcome) {
    throw new Error(
      `${command.operation} on ${before.state}: got ${step.outcome}, expected ${outcome}`,
    );
  }
  if (step.outcome !== "applied") {
    if (step.effects.length !== 0) throw new Error(`${step.outcome} must have no effects (I7)`);
    if (step.next.state !== before.state || step.next.responseKey !== before.responseKey) {
      throw new Error(`${step.outcome} must leave the ask unchanged (I2, I7)`);
    }
  }

  world.ask = step.next;
  for (const effect of step.effects) {
    if (effect.kind === "store_response") world.storedKeys.push(effect.idempotencyKey);
    else world.events.push(effect.outcome);
  }
  if (world.firstFinal === null && isFinalState(step.next.state)) {
    world.firstFinal = step.next.state;
  }
  if (command.operation === "answer") {
    const replies = world.repliesByKey.get(command.idempotencyKey) ?? [];
    replies.push(step.outcome);
    world.repliesByKey.set(command.idempotencyKey, replies);
  }
  return step;
}

const keys = gs.sampledFrom(["key-a", "key-b", "key-c"]);

const machine: hegel.stateful.StateMachine<World> = {
  rules: {
    answer: (tc, world) => {
      apply(world, { operation: "answer", idempotencyKey: tc.draw(keys, "key") });
    },
    cancel: (_tc, world) => {
      apply(world, { operation: "cancel" });
    },
    expire: (_tc, world) => {
      apply(world, { operation: "expire" });
    },
  },
  invariants: {
    "I2 one state, and a final state never changes": (_tc, world) => {
      if (!(ASK_STATES as readonly AskState[]).includes(world.ask.state)) {
        throw new Error(`unknown state ${world.ask.state}`);
      }
      if (world.firstFinal !== null && world.ask.state !== world.firstFinal) {
        throw new Error(`left the final state ${world.firstFinal} for ${world.ask.state}`);
      }
    },
    "I3 a response exists exactly when answered, and only one": (_tc, world) => {
      const answered = world.ask.state === "answered";
      if ((world.ask.responseKey !== null) !== answered) {
        throw new Error(`state ${world.ask.state} with responseKey ${world.ask.responseKey}`);
      }
      if (world.storedKeys.length !== (answered ? 1 : 0)) {
        throw new Error(`${world.storedKeys.length} responses stored in state ${world.ask.state}`);
      }
      if (answered && world.storedKeys[0] !== world.ask.responseKey) {
        throw new Error("the stored response is not the one the ask points to");
      }
    },
    "I4 exactly one event per resolution, naming the final state": (_tc, world) => {
      const final = isFinalState(world.ask.state);
      if (world.events.length !== (final ? 1 : 0)) {
        throw new Error(`${world.events.length} events in state ${world.ask.state}`);
      }
      if (final && world.events[0] !== world.ask.state) {
        throw new Error(`event says ${world.events[0]} but the ask is ${world.ask.state}`);
      }
    },
    "I7 a repeated answer gets the same result as the first": (_tc, world) => {
      for (const [key, replies] of world.repliesByKey) {
        const [first, ...rest] = replies;
        const succeeded = first === "applied" || first === "replayed";
        for (const reply of rest) {
          if (succeeded && reply !== "replayed") {
            throw new Error(`${key} succeeded, then a repeat was ${reply}`);
          }
          if (!succeeded && reply !== "rejected") {
            throw new Error(`${key} was rejected, then a repeat was ${reply}`);
          }
        }
        if (succeeded && world.ask.responseKey !== key) {
          throw new Error(`${key} was told it succeeded but the stored response is another`);
        }
      }
    },
  },
};

test("PBT-3 I2 I3 I4 I7 hold for any sequence of answers, cancels and expiries", () =>
  hegel.test((tc) => {
    hegel.stateful.run(tc, machine, {
      ask: NEW_ASK,
      firstFinal: null,
      storedKeys: [],
      events: [],
      repliesByKey: new Map(),
    });
  }));
