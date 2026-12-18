import {
  ApproveForm,
  ApproveResponse,
  Body,
  ChannelName,
  ChoiceForm,
  ChoiceOption,
  FromLabel,
  IdempotencyKey,
  LIMITS,
  TextForm,
  TextResponse,
  Title,
  TOOLS,
} from "@agi/protocol";
import { expect, test } from "vitest";
import { createPostLimiter, fitsAgentHtmlLimit, pastRetention, utf8Length } from "../src/index.ts";

function edges(min: number, max: number, accepts: (size: number) => boolean) {
  for (const size of [min - 1, min, min + 1, max - 1, max, max + 1]) {
    expect(accepts(size), `size ${size} in ${min}..${max}`).toBe(size >= min && size <= max);
  }
}

test("channel, message and idempotency key boundaries", () => {
  edges(1, LIMITS.channelName.maxLength, (n) => ChannelName.safeParse("a".repeat(n)).success);
  edges(1, LIMITS.titleMaxLength, (n) => Title.safeParse("x".repeat(n)).success);
  edges(1, LIMITS.bodyMaxLength, (n) => Body.safeParse("x".repeat(n)).success);
  edges(1, LIMITS.fromLabelMaxLength, (n) => FromLabel.safeParse("x".repeat(n)).success);
  edges(8, 128, (n) => IdempotencyKey.safeParse("a".repeat(n)).success);
  expect(ChannelName.safeParse("Upper").success).toBe(false);
  expect(IdempotencyKey.safeParse("key/with/slashes").success).toBe(false);
});

test("form and answer boundaries", () => {
  edges(
    LIMITS.choiceOptions.min,
    LIMITS.choiceOptions.max,
    (n) =>
      ChoiceForm.safeParse({
        kind: "choice",
        options: Array.from({ length: n }, (_, i) => ({ id: String(i), label: "item" })),
      }).success,
  );
  edges(
    1,
    LIMITS.optionLabelMaxLength,
    (n) => ChoiceOption.safeParse({ id: "one", label: "x".repeat(n) }).success,
  );
  for (const key of ["approve_label", "deny_label"]) {
    edges(
      1,
      LIMITS.buttonLabelMaxLength,
      (n) => ApproveForm.safeParse({ kind: "approve", [key]: "x".repeat(n) }).success,
    );
  }
  edges(
    1,
    LIMITS.textAnswerMaxLength,
    (n) => TextForm.safeParse({ kind: "text", max_length: n }).success,
  );
  edges(
    1,
    LIMITS.textAnswerMaxLength,
    (n) => TextResponse.safeParse({ text: "x".repeat(n) }).success,
  );
  edges(
    1,
    LIMITS.textAnswerMaxLength,
    (n) => ApproveResponse.safeParse({ decision: "denied", comment: "x".repeat(n) }).success,
  );
});

test("ask deadlines, waits and page sizes accept both endpoints and an omitted value", () => {
  const ask = { channel: "build", title: "Publish?", form: { kind: "approve" } };
  const wait = { message_id: `msg_${"0".repeat(26)}` };
  const { askDeadlineSeconds, waitSeconds, listPageSize } = LIMITS;
  edges(
    askDeadlineSeconds.min,
    askDeadlineSeconds.max,
    (expires_in_s) => TOOLS.post_ask.input.safeParse({ ...ask, expires_in_s }).success,
  );
  edges(
    waitSeconds.min,
    waitSeconds.max,
    (timeout_s) => TOOLS.wait_for_response.input.safeParse({ ...wait, timeout_s }).success,
  );
  edges(1, listPageSize.max, (limit) => TOOLS.list_messages.input.safeParse({ limit }).success);
  expect(TOOLS.post_ask.input.safeParse(ask).success).toBe(true);
  expect(TOOLS.wait_for_response.input.safeParse(wait).success).toBe(true);
  expect(TOOLS.list_messages.input.safeParse({}).success).toBe(true);
  expect([askDeadlineSeconds.default, waitSeconds.default, listPageSize.default]).toEqual([
    86_400, 50, 50,
  ]);
});

test("the HTML and values byte budgets count encoded bytes, not UTF-16 units", () => {
  for (const [kind, max] of [
    ["html", 64 * 1024],
    ["values", 16 * 1024],
  ] as const) {
    for (const size of [max - 1, max, max + 1]) {
      const prefix = "Aé界🌐";
      const value = prefix + "x".repeat(size - Buffer.byteLength(prefix));
      expect(utf8Length(value)).toBe(size);
      expect(fitsAgentHtmlLimit(kind, value)).toBe(size <= max);
    }
  }
  expect(utf8Length("\ud800")).toBe(3);
});

test("retention ends exactly 30 days after creation", () => {
  const start = 12_345;
  const end = start + 30 * 86_400_000;
  expect(pastRetention(start, end - 1)).toBe(false);
  expect(pastRetention(start, end)).toBe(true);
  expect(pastRetention(start, end + 1)).toBe(true);
});

test("the 61st post waits for the oldest admission, not a wall-clock minute", () => {
  let now = 59_999;
  const admit = createPostLimiter(() => now);
  expect(admit("one").allowed).toBe(true);
  now += 1;
  for (let i = 2; i <= LIMITS.postsPerMinutePerOwner; i++) expect(admit("one").allowed).toBe(true);
  expect(admit("one")).toEqual({ allowed: false, retryAfterSeconds: 60 });
  expect(admit("two").allowed).toBe(true);
  now = 119_998;
  expect(admit("one")).toEqual({ allowed: false, retryAfterSeconds: 1 });
  now += 1;
  expect(admit("one").allowed).toBe(true);
  expect(admit("one")).toEqual({ allowed: false, retryAfterSeconds: 1 });
  now += 1;
  expect(admit("one").allowed).toBe(true);
});

test("a clock correction does not release slots early", () => {
  let now = 100;
  const admit = createPostLimiter(() => now);
  admit("one");
  now = 90;
  for (let i = 1; i < LIMITS.postsPerMinutePerOwner; i++) admit("one");
  now = 60_099;
  expect(admit("one").allowed).toBe(false);
  now = Number.NaN;
  expect(() => admit("one")).toThrow(RangeError);
});
