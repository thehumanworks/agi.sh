import type { Form, Message } from "@agi/protocol";
import { expect, test } from "vitest";
import { buildPush } from "../src/index.ts";

const notice = {
  kind: "notice",
  id: "msg_00000000000000000000000001",
  created_at: "2026-12-18T12:00:00Z",
  priority: "normal",
  channel: "releases",
  body: "All checks passed.",
} as const satisfies Message;

test("a notice is an alert grouped by channel and retried under the same message ID", () => {
  const push = buildPush(notice);
  expect(push.headers).toEqual({
    "content-type": "application/json",
    "apns-push-type": "alert",
    "apns-priority": "10",
    "apns-topic": "sh.thehuman.agi",
    "apns-collapse-id": notice.id,
  });
  expect(JSON.parse(push.body)).toEqual({
    aps: {
      alert: { title: "releases", body: notice.body },
      "thread-id": "releases",
      category: "notice",
      sound: "default",
    },
    message_id: notice.id,
  });
  expect(buildPush(notice)).toEqual(push);
  const low = buildPush({ ...notice, priority: "low" });
  expect(low.headers["apns-priority"]).toBe("5");
  expect(JSON.parse(low.body).aps).not.toHaveProperty("sound");
});

test("each form selects a different category without sending the form or a response", () => {
  const forms: Form[] = [
    { kind: "approve", deny_label: "Not today" },
    { kind: "text", placeholder: "Tell me more" },
    {
      kind: "choice",
      options: [
        { id: "a", label: "Now" },
        { id: "b", label: "Later" },
      ],
    },
  ];
  for (const form of forms) {
    const push = buildPush({
      kind: "ask",
      id: notice.id,
      created_at: notice.created_at,
      expires_at: "2026-12-19T12:00:00Z",
      title: "Ship?",
      channel: notice.channel,
      priority: "high",
      status: "open",
      form,
    });
    expect(JSON.parse(push.body)).toEqual({
      aps: {
        alert: { title: "Ship?" },
        category: form.kind,
        "thread-id": notice.channel,
        sound: "default",
      },
      message_id: notice.id,
    });
    expect(push.headers["apns-collapse-id"]).toBe(notice.id);
  }
});

test("an exact 4096-byte JSON body is unchanged, including escaped characters", () => {
  const overhead = Buffer.byteLength(buildPush(notice).body) - notice.body.length;
  const prefix = '"\\\n\u0000';
  const room = 4096 - overhead - (Buffer.byteLength(JSON.stringify(prefix)) - 2);
  for (const offset of [-1, 0, 1]) {
    const body = prefix + "a".repeat(room + offset);
    const push = buildPush({ ...notice, body });
    expect(Buffer.byteLength(push.body)).toBe(4096 + Math.min(0, offset));
    expect(JSON.parse(push.body).aps.alert.body).toBe(offset <= 0 ? body : `${body.slice(0, -4)}…`);
  }
});

test("a truncation cannot leave half an emoji, flag or combining sequence", () => {
  const overhead = Buffer.byteLength(buildPush(notice).body) - notice.body.length;
  const prefix = "x".repeat(4096 - overhead - Buffer.byteLength("…") - 2);
  for (const cluster of ["👩🏾‍💻", "e\u0301", "🇵🇹", "🛰️"]) {
    const body = `${prefix}${cluster} more`;
    const push = buildPush({ ...notice, body });
    expect(JSON.parse(push.body).aps.alert.body).toBe(`${prefix}…`);
  }
  const oneCluster = "e" + "\u0301".repeat(3999);
  expect(JSON.parse(buildPush({ ...notice, body: oneCluster }).body).aps.alert.body).toBe("…");
});
