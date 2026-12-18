import { LIMITS } from "@agi/protocol";

const MINUTE_MS = 60_000;

export function utf8Length(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.charCodeAt(0);
    bytes += char.length === 2 ? 4 : code < 128 ? 1 : code < 2048 ? 2 : 3;
  }
  return bytes;
}

export function fitsAgentHtmlLimit(kind: "html" | "values", serialized: string): boolean {
  const max = kind === "html" ? LIMITS.agentHtmlMaxBytes : LIMITS.agentHtmlValuesMaxBytes;
  return utf8Length(serialized) <= max;
}

export function pastRetention(createdAtMs: number, nowMs: number): boolean {
  return nowMs - createdAtMs >= LIMITS.retentionDays * 24 * 60 * MINUTE_MS;
}

type Admission = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export function createPostLimiter(clock: () => number) {
  const windows = new Map<string, number[]>();
  return (owner: string): Admission => {
    const now = clock();
    if (!Number.isSafeInteger(now) || now < 0) throw new RangeError("expected milliseconds");
    const recent = (windows.get(owner) ?? []).filter((time) => now - time < MINUTE_MS);
    const first = recent[0];
    if (first !== undefined && recent.length >= LIMITS.postsPerMinutePerOwner) {
      return { allowed: false, retryAfterSeconds: Math.ceil((MINUTE_MS - (now - first)) / 1000) };
    }
    recent.push(Math.max(now, recent.at(-1) ?? now));
    windows.set(owner, recent);
    return { allowed: true };
  };
}
