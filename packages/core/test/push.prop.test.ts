import { strictEqual } from "node:assert";
import { LIMITS, type Message } from "@agi/protocol";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import { bodies, channelNames, forms, messageIds, priorities, titles } from "./generators.ts";
import { buildPush } from "./subjects.ts";

const longBodies = gs.composite((tc) => {
  const unit = tc.draw(gs.sampledFrom(["a", "界", "🌐", "a\u0301", "👩🏾‍💻", '"\\\n', "\u0000"]));
  const max = Math.floor(LIMITS.bodyMaxLength / unit.length);
  return unit.repeat(tc.draw(gs.oneOf(gs.just(max), gs.integers({ minValue: 1, maxValue: max }))));
});

const messages = gs.composite((tc): Message => {
  const props = {
    id: tc.draw(messageIds),
    channel: tc.draw(channelNames),
    priority: tc.draw(priorities),
    created_at: "2026-12-18T12:00:00Z",
  };
  const body = tc.draw(gs.oneOf(bodies, longBodies));
  if (tc.draw(gs.booleans())) {
    return {
      ...props,
      kind: "notice",
      body,
      ...(tc.draw(gs.booleans()) ? { title: tc.draw(titles) } : {}),
    };
  }
  return {
    ...props,
    kind: "ask",
    title: tc.draw(titles),
    ...(tc.draw(gs.booleans()) ? { body } : {}),
    form: tc.draw(forms),
    status: "open",
    expires_at: "2026-12-19T12:00:00Z",
  };
});

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

test("PBT-9 every push is valid JSON within 4096 UTF-8 bytes and keeps whole characters", () =>
  hegel.test((tc) => {
    const message = tc.draw(messages, "message");
    const push = buildPush(message);
    const bytes = Buffer.byteLength(push.body);
    if (bytes > 4096) throw new Error(`push uses ${bytes} bytes`);
    const payload = JSON.parse(push.body);
    strictEqual(push.headers["apns-collapse-id"], message.id);
    strictEqual(payload.message_id, message.id);
    strictEqual(payload.aps.category, message.kind === "ask" ? message.form.kind : "notice");
    const { title, body } = payload.aps.alert;
    strictEqual(title, message.title ?? message.channel);
    if (body === message.body) return;
    if (typeof body !== "string" || !message.body || !body.endsWith("…")) {
      throw new Error("missing or unmarked truncation");
    }
    const prefix = body.slice(0, -1);
    if (!message.body.startsWith(prefix)) throw new Error("not a prefix");
    const next = graphemes.segment(message.body).containing(prefix.length);
    if (!next || next.index !== prefix.length) throw new Error("split a character");
    for (const candidate of [message.body, `${prefix}${next.segment}…`]) {
      payload.aps.alert.body = candidate;
      if (Buffer.byteLength(JSON.stringify(payload)) <= 4096) throw new Error("cut too early");
    }
  }));
