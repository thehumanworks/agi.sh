// hegel generators for the project's contracts. "Valid" generators build
// values from the spec's rules directly, without using the schemas under test.

import { type Form, LIMITS, type Response } from "@agi/protocol";
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";

type Gen<T> = gs.PrintableGenerator<T>;

/** Text whose JavaScript length equals its number of characters, so bounds are exact. */
export function plainText(minSize: number, maxSize: number): Gen<string> {
  return gs.text({ minSize, maxSize, maxCodepoint: 0xd7ff });
}

/** Draw each optional field or leave it out. */
function withOptional<T extends Record<string, unknown>>(
  tc: TestCase,
  required: T,
  optional: { [key: string]: Gen<unknown> },
): T {
  const value: Record<string, unknown> = { ...required };
  for (const [key, generator] of Object.entries(optional)) {
    if (tc.draw(gs.booleans())) value[key] = tc.draw(generator);
  }
  return value as T;
}

export const channelNames: Gen<string> = gs.fromRegex("[a-z0-9-]{1,48}", { fullmatch: true });
export const optionIds: Gen<string> = gs.fromRegex("[a-z0-9_-]{1,32}", { fullmatch: true });
export const idempotencyKeys: Gen<string> = gs.fromRegex("[A-Za-z0-9_.:-]{8,128}", {
  fullmatch: true,
});
export const priorities: Gen<"low" | "normal" | "high"> = gs.sampledFrom([
  "low",
  "normal",
  "high",
] as const);
export const titles: Gen<string> = plainText(1, LIMITS.titleMaxLength);
export const bodies: Gen<string> = plainText(1, LIMITS.bodyMaxLength);

export const forms: Gen<Form> = gs.composite((tc): Form => {
  const kind = tc.draw(gs.sampledFrom(["approve", "choice", "text"] as const));
  switch (kind) {
    case "approve":
      return withOptional(
        tc,
        { kind },
        {
          approve_label: plainText(1, LIMITS.buttonLabelMaxLength),
          deny_label: plainText(1, LIMITS.buttonLabelMaxLength),
          allow_comment: gs.booleans(),
        },
      );
    case "choice": {
      const ids = tc.draw(
        gs.arrays(optionIds, {
          minSize: LIMITS.choiceOptions.min,
          maxSize: LIMITS.choiceOptions.max,
          unique: true,
        }),
      );
      const options = ids.map((id) => ({
        id,
        label: tc.draw(plainText(1, LIMITS.optionLabelMaxLength)),
      }));
      return withOptional(tc, { kind, options }, { multiple: gs.booleans() });
    }
    case "text":
      return withOptional(
        tc,
        { kind },
        {
          placeholder: plainText(0, LIMITS.titleMaxLength),
          multiline: gs.booleans(),
          max_length: gs.integers({ minValue: 1, maxValue: LIMITS.textAnswerMaxLength }),
        },
      );
  }
});

/** A response that answers the form, built from the rules in spec 4.5. */
export function validResponsesFor(form: Form): Gen<Response> {
  return gs.composite((tc): Response => {
    switch (form.kind) {
      case "approve": {
        const decision = tc.draw(gs.sampledFrom(["approved", "denied"] as const));
        if (form.allow_comment === true && tc.draw(gs.booleans())) {
          return { decision, comment: tc.draw(plainText(1, LIMITS.textAnswerMaxLength)) };
        }
        return { decision };
      }
      case "choice": {
        const ids = form.options.map((option) => option.id);
        const selected =
          form.multiple === true
            ? tc.draw(gs.subsequences(ids, { minSize: 1 }))
            : [tc.draw(gs.sampledFrom(ids))];
        return { selected };
      }
      case "text":
        return { text: tc.draw(plainText(1, form.max_length ?? LIMITS.textAnswerMaxLength)) };
    }
  });
}

/** One way of breaking a valid response, chosen to fit the form. */
export function brokenResponsesFor(form: Form, valid: Response): Gen<unknown> {
  return gs.composite((tc): unknown => {
    const common: (() => unknown)[] = [
      () => ({ ...valid, unexpected: true }),
      () => null,
      () => [valid],
      () => JSON.stringify(valid),
    ];
    const specific: (() => unknown)[] = [];
    switch (form.kind) {
      case "approve":
        specific.push(
          () => ({ ...valid, decision: "maybe" }),
          () => ({ ...valid, comment: "" }),
          () => ({ comment: "no decision" }),
        );
        if (form.allow_comment !== true) {
          specific.push(() => ({ ...valid, comment: "not asked for" }));
        }
        break;
      case "choice": {
        const ids = form.options.map((option) => option.id);
        const selected = (valid as { selected: string[] }).selected;
        const unknown = `${ids.join("")}x`.slice(0, 32);
        specific.push(
          () => ({ selected: [] }),
          () => ({ selected: [...selected, selected[0]] }),
          () => ({ selected: [1] }),
        );
        if (!ids.includes(unknown)) specific.push(() => ({ selected: [unknown] }));
        if (form.multiple !== true) specific.push(() => ({ selected: ids.slice(0, 2) }));
        break;
      }
      case "text":
        specific.push(
          () => ({ text: "" }),
          () => ({ text: 7 }),
          () => ({ text: "x".repeat((form.max_length ?? LIMITS.textAnswerMaxLength) + 1) }),
        );
        break;
    }
    const all = [...common, ...specific];
    const index = tc.draw(gs.integers({ minValue: 0, maxValue: all.length - 1 }));
    const pick = all[index];
    if (pick === undefined) throw new Error("unreachable: index is within bounds");
    return pick();
  });
}

const jsonLeaves: Gen<unknown> = gs.oneOf<unknown>(
  gs.just(null),
  gs.booleans(),
  gs.integers(),
  gs.text({ maxSize: 12 }),
  gs.sampledFrom(["approved", "denied", "approve", "choice", "text"]),
);

const jsonKeys: Gen<string> = gs.oneOf<string>(
  gs.sampledFrom(["decision", "comment", "selected", "text", "kind", "options", "id"]),
  gs.text({ maxSize: 6 }),
);

/** Any JSON value, leaning towards the field names the schemas use. */
export function jsonValues(depth = 3): Gen<unknown> {
  if (depth === 0) return jsonLeaves;
  const inner = jsonValues(depth - 1);
  return gs.oneOf<unknown>(
    jsonLeaves,
    gs.arrays(inner, { maxSize: 4 }),
    gs.composite((tc) => {
      const entries = tc.draw(gs.arrays(gs.tuples(jsonKeys, inner), { maxSize: 4 }));
      return Object.fromEntries(entries);
    }),
  );
}

export const messageIds: Gen<string> = gs.fromRegex("msg_[0-9A-HJKMNP-TV-Z]{26}", {
  fullmatch: true,
});

/** A valid post_ask input, built from spec 4.5 and the limits in 4.9. */
export const postAskInputs: Gen<Record<string, unknown>> = gs.composite((tc) =>
  withOptional(
    tc,
    { channel: tc.draw(channelNames), title: tc.draw(titles), form: tc.draw(forms) },
    {
      body: bodies,
      expires_in_s: gs.integers({
        minValue: LIMITS.askDeadlineSeconds.min,
        maxValue: LIMITS.askDeadlineSeconds.max,
      }),
      priority: priorities,
      from: plainText(1, LIMITS.fromLabelMaxLength),
      idempotency_key: idempotencyKeys,
    },
  ),
);

/** One way of breaking a valid post_ask input. */
export function brokenPostAskInputs(valid: Record<string, unknown>): Gen<unknown> {
  const breaks: (() => unknown)[] = [
    () => ({ ...valid, unexpected: 1 }),
    () => ({ ...valid, title: "" }),
    () => ({ ...valid, title: "x".repeat(LIMITS.titleMaxLength + 1) }),
    () => ({ ...valid, body: "" }),
    () => ({ ...valid, body: "x".repeat(LIMITS.bodyMaxLength + 1) }),
    () => ({ ...valid, channel: "Has Capitals" }),
    () => ({ ...valid, channel: "x".repeat(LIMITS.channelName.maxLength + 1) }),
    () => ({ ...valid, expires_in_s: 0 }),
    () => ({ ...valid, expires_in_s: LIMITS.askDeadlineSeconds.max + 1 }),
    () => ({ ...valid, expires_in_s: 1.5 }),
    () => ({ ...valid, priority: "urgent" }),
    () => ({ ...valid, idempotency_key: "short" }),
    () => ({ ...valid, form: { kind: "unknown" } }),
    () => {
      const { form: _form, ...rest } = valid;
      return rest;
    },
  ];
  return gs.composite((tc) => {
    const pick = breaks[tc.draw(gs.integers({ minValue: 0, maxValue: breaks.length - 1 }))];
    if (pick === undefined) throw new Error("unreachable: index is within bounds");
    return pick();
  });
}
