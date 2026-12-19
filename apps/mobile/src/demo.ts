import { Message, type Response, responseSchemaFor } from "@agi/protocol";

export type Question = Extract<Message, { kind: "ask" }>;
export type Answer = Response;

export const samples: Pick<Question, "title" | "channel" | "body" | "form" | "from">[] = [
  {
    title: "Ship the new onboarding flow?",
    body: "All 42 checks passed. Can I roll this out to the first 10% of users?",
    channel: "releases",
    from: "Demo agent",
    form: { kind: "approve", allow_comment: true },
  },
  {
    title: "Who should get the next build?",
    body: "Pick one group for the preview.",
    channel: "mobile",
    from: "Demo agent",
    form: {
      kind: "choice",
      options: [
        { id: "team", label: "Our team" },
        { id: "testers", label: "Beta testers" },
        { id: "everyone", label: "Everyone" },
      ],
    },
  },
  {
    title: "What should the release note say?",
    body: "I’ve updated the screenshots. I just need a headline.",
    channel: "notes",
    from: "Demo agent",
    form: { kind: "text", placeholder: "Write a headline", max_length: 120 },
  },
];

export function sampleInbox() {
  return samples.map((sample, index) =>
    question({
      ...sample,
      id: `msg_${String(index + 1).padStart(26, "0")}`,
      kind: "ask",
      priority: "normal",
      status: "open",
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    }),
  );
}

export function question(value: unknown) {
  const message = Message.parse(value);
  if (message.kind !== "ask") throw new Error("Not a question");
  return message;
}

export function answerSample(ask: Question, answer: Answer) {
  if (ask.status !== "open") throw new Error("Already answered");
  const response = responseSchemaFor(ask.form).parse(answer);
  return question({ ...ask, status: "answered", response });
}

export function answerLabel(ask: Question) {
  const { form, response } = ask;
  if (!response) return ask.status === "expired" ? "Expired" : "Cancelled";
  if ("decision" in response) {
    const label = response.decision === "approved" ? "Approved" : "Denied";
    return response.comment ? `${label} · ${response.comment}` : label;
  }
  if ("text" in response) return response.text;
  if (form.kind !== "choice") throw new Error("Invalid selection");
  return form.options
    .filter((o) => response.selected.includes(o.id))
    .map((o) => o.label)
    .join(", ");
}
