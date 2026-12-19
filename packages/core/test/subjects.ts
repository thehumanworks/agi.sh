// What the property tests exercise: the real implementations, or one mutant
// when PBT_MUTANT names it.
import { matchesSubscription as realMatches, TOOLS } from "@agi/protocol";
import * as real from "../src/index.ts";
import * as mutants from "./mutants.ts";

/** `kills` names the property that must fail when the mutant is in place. */
export const MUTANTS = {
  "events-inclusive-cursor": {
    kills: "PBT-6",
    subjects: { createStore: mutants.storeIncludesCursor },
  },
  "events-skip-trim-notice": {
    kills: "PBT-6",
    subjects: { createStore: mutants.storeSkipsNotice },
  },
  "events-ignore-filter": {
    kills: "PBT-6",
    subjects: { createStore: mutants.storeIgnoresFilter },
  },
  "cursor-loose": {
    kills: "PBT-7",
    subjects: { decodeCursor: mutants.decodeLooseCursor },
  },
  "cursor-32-bit": {
    kills: "PBT-7",
    subjects: { decodeCursor: mutants.decodeNarrowCursor },
  },
  "store-ignores-owner": {
    kills: "PBT-5",
    subjects: { createStore: mutants.storeIgnoresOwner },
  },
  "store-moves-channel": {
    kills: "PBT-5",
    subjects: { createStore: mutants.storeMovesChannel },
  },
  "transition-overwrites": {
    kills: "PBT-3",
    subjects: { transition: mutants.transitionOverwrites },
  },
  "transition-ignores-key": {
    kills: "PBT-3",
    subjects: { transition: mutants.transitionIgnoresKey },
  },
  "validate-any-option": {
    kills: "PBT-2",
    subjects: { validateResponse: mutants.validateAnyOption },
  },
  "ids-random-first": {
    kills: "PBT-1",
    subjects: { createId: mutants.createIdRandomFirst },
  },
  "schema-loose-title": {
    kills: "PBT-4",
    subjects: { postAskInput: mutants.postAskInputLooseTitle },
  },
  "filter-ignores-message-id": {
    kills: "PBT-6",
    subjects: { matchesSubscription: mutants.matchesIgnoringMessageId },
  },
  "post-fixed-minute": {
    kills: "PBT-8",
    subjects: { createPostLimiter: mutants.fixedMinuteLimiter },
  },
  "push-unbounded": {
    kills: "PBT-9",
    subjects: { buildPush: mutants.unboundedPush },
  },
  "push-split-character": {
    kills: "PBT-9",
    subjects: { buildPush: mutants.splitCharacterPush },
  },
} as const;

type MutantName = keyof typeof MUTANTS;

interface Subjects {
  decodeCursor: typeof real.decodeCursor;
  createStore: typeof real.createStore;
  transition: typeof real.transition;
  validateResponse: typeof real.validateResponse;
  createId: typeof real.createId;
  postAskInput: {
    safeParse: (input: unknown) => {
      success: boolean;
      data?: unknown;
      error?: { message: string };
    };
  };
  matchesSubscription: typeof realMatches;
  createPostLimiter: typeof real.createPostLimiter;
  buildPush: typeof real.buildPush;
}

function isMutantName(name: string): name is MutantName {
  return name in MUTANTS;
}

const chosen = process.env.PBT_MUTANT ?? "";
if (chosen !== "" && !isMutantName(chosen)) {
  throw new Error(`PBT_MUTANT is "${chosen}", expected one of: ${Object.keys(MUTANTS).join(", ")}`);
}
const overrides: Partial<Subjects> = isMutantName(chosen) ? MUTANTS[chosen].subjects : {};

export const createStore = overrides.createStore ?? real.createStore;
export const decodeCursor = overrides.decodeCursor ?? real.decodeCursor;
export const transition = overrides.transition ?? real.transition;
export const validateResponse = overrides.validateResponse ?? real.validateResponse;
export const createId = overrides.createId ?? real.createId;
export const postAskInput = overrides.postAskInput ?? TOOLS.post_ask.input;
export const matchesSubscription = overrides.matchesSubscription ?? realMatches;
export const createPostLimiter = overrides.createPostLimiter ?? real.createPostLimiter;
export const buildPush = overrides.buildPush ?? real.buildPush;
export const { timeOfId, NEW_ASK, encodeCursor } = real;
