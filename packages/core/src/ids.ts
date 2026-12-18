import { ID_ALPHABET, ID_BODY_LENGTH, ID_PREFIXES, type IdKind } from "@agi/protocol";

const TIME_CHARS = 10;
const RANDOM_BYTES = 10;
const MAX_TIME_MS = 2 ** 48 - 1;

/**
 * Build an ID from the time and ten random bytes, both supplied by the caller.
 * IDs of one kind sort, as strings, in the order of their creation time.
 */
export function createId(kind: IdKind, timeMs: number, randomness: Uint8Array): string {
  if (!Number.isInteger(timeMs) || timeMs < 0 || timeMs > MAX_TIME_MS) {
    throw new RangeError(`timeMs must be an integer from 0 to ${MAX_TIME_MS}`);
  }
  if (randomness.length !== RANDOM_BYTES) {
    throw new RangeError(`randomness must be exactly ${RANDOM_BYTES} bytes`);
  }

  let time = "";
  let remaining = timeMs;
  for (let i = 0; i < TIME_CHARS; i += 1) {
    time = ID_ALPHABET.charAt(remaining % 32) + time;
    remaining = Math.floor(remaining / 32);
  }

  let bits = 0n;
  for (const byte of randomness) bits = (bits << 8n) | BigInt(byte);
  let random = "";
  for (let i = 0; i < ID_BODY_LENGTH - TIME_CHARS; i += 1) {
    random = ID_ALPHABET.charAt(Number(bits & 31n)) + random;
    bits >>= 5n;
  }

  return `${ID_PREFIXES[kind]}_${time}${random}`;
}

/** The creation time encoded in an ID made by createId. */
export function timeOfId(id: string): number {
  const body = id.slice(id.indexOf("_") + 1);
  let timeMs = 0;
  for (const char of body.slice(0, TIME_CHARS)) {
    const digit = ID_ALPHABET.indexOf(char);
    if (digit < 0) throw new RangeError("not an ID made by createId");
    timeMs = timeMs * 32 + digit;
  }
  return timeMs;
}
