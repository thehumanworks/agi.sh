import type { Message } from "@agi/protocol";
import { utf8Length } from "./limits.ts";

const maxBytes = 4096;
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

function payload(message: Message): string {
  const encode = (body: string | undefined) =>
    JSON.stringify({
      aps: {
        alert: { title: message.title ?? message.channel, body },
        category: message.kind === "ask" ? message.form.kind : "notice",
        "thread-id": message.channel,
        sound: message.priority === "low" ? undefined : "default",
      },
      message_id: message.id,
    });

  const full = encode(message.body);
  if (utf8Length(full) <= maxBytes) return full;

  let remaining = maxBytes - utf8Length(encode("…"));
  if (remaining < 0 || message.body === undefined) throw new RangeError("push metadata too large");
  let end = 0;
  for (const { segment } of graphemes.segment(message.body)) {
    remaining -= utf8Length(JSON.stringify(segment)) - 2;
    if (remaining < 0) break;
    end += segment.length;
  }
  return encode(`${message.body.slice(0, end)}…`);
}

export function buildPush(message: Message) {
  return {
    headers: {
      "content-type": "application/json",
      "apns-push-type": "alert",
      "apns-topic": "sh.thehuman.agi",
      "apns-collapse-id": message.id,
      "apns-priority": message.priority === "low" ? "5" : "10",
    },
    body: payload(message),
  };
}
