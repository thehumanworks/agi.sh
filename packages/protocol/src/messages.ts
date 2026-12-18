import * as z from "zod";
import { ASK_STATES } from "./ask-machine.ts";
import { Form, Response } from "./forms.ts";
import { MessageId } from "./ids.ts";
import { LIMITS } from "./limits.ts";

export const ChannelName = z.string().regex(LIMITS.channelName.pattern);
export const Priority = z.enum(["low", "normal", "high"]);
export const Title = z.string().min(1).max(LIMITS.titleMaxLength);
export const Body = z.string().min(1).max(LIMITS.bodyMaxLength);
export const FromLabel = z.string().min(1).max(LIMITS.fromLabelMaxLength);
export const IdempotencyKey = z.string().regex(LIMITS.idempotencyKey.pattern);
export const Timestamp = z.iso.datetime();
export const AskStatus = z.enum(ASK_STATES);

export const Channel = z.strictObject({
  name: ChannelName,
  title: Title.optional(),
  muted: z.boolean(),
  archived: z.boolean(),
});
export type Channel = z.infer<typeof Channel>;

export const Notice = z.strictObject({
  id: MessageId,
  kind: z.literal("notice"),
  channel: ChannelName,
  title: Title.optional(),
  body: Body,
  priority: Priority,
  from: FromLabel.optional(),
  created_at: Timestamp,
});

export const Ask = z
  .strictObject({
    id: MessageId,
    kind: z.literal("ask"),
    channel: ChannelName,
    title: Title,
    body: Body.optional(),
    priority: Priority,
    from: FromLabel.optional(),
    created_at: Timestamp,
    form: Form,
    status: AskStatus,
    expires_at: Timestamp,
    response: Response.optional(),
  })
  // Invariant I3: a response exists exactly when the ask is answered.
  .refine((ask) => (ask.response !== undefined) === (ask.status === "answered"), {
    error: "a response is present exactly when status is answered",
  });

export const Message = z.union([Notice, Ask]);
export type Message = z.infer<typeof Message>;
