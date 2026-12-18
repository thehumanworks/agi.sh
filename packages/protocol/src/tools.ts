import * as z from "zod";
import { Form, Response } from "./forms.ts";
import { MessageId } from "./ids.ts";
import { LIMITS } from "./limits.ts";
import {
  AskStatus,
  Body,
  Channel,
  ChannelName,
  FromLabel,
  IdempotencyKey,
  Message,
  Priority,
  Timestamp,
  Title,
} from "./messages.ts";

const ResponseResult = z
  .strictObject({ status: AskStatus, response: Response.optional() })
  .refine((result) => (result.response !== undefined) === (result.status === "answered"), {
    error: "a response is present exactly when status is answered",
  });

/** The agent interface (spec 4.5): one entry per MCP tool, with its input and result. */
export const TOOLS = {
  post_notice: {
    description: "Post a one-way notice to a channel.",
    input: z.strictObject({
      channel: ChannelName,
      body: Body,
      title: Title.optional(),
      priority: Priority.optional(),
      from: FromLabel.optional(),
      idempotency_key: IdempotencyKey.optional(),
    }),
    result: z.strictObject({ message_id: MessageId }),
  },
  post_ask: {
    description:
      "Post a question with a form. Returns the message ID the answer is stored against.",
    input: z.strictObject({
      channel: ChannelName,
      title: Title,
      form: Form,
      body: Body.optional(),
      expires_in_s: z
        .int()
        .min(LIMITS.askDeadlineSeconds.min)
        .max(LIMITS.askDeadlineSeconds.max)
        .optional(),
      priority: Priority.optional(),
      from: FromLabel.optional(),
      idempotency_key: IdempotencyKey.optional(),
    }),
    result: z.strictObject({ message_id: MessageId, expires_at: Timestamp }),
  },
  get_response: {
    description: "Read the state of an ask and, once answered, the stored response.",
    input: z.strictObject({ message_id: MessageId }),
    result: ResponseResult,
  },
  wait_for_response: {
    description:
      "Hold the call open until the ask is resolved or the timeout passes. Returns status open on timeout.",
    input: z.strictObject({
      message_id: MessageId,
      timeout_s: z.int().min(LIMITS.waitSeconds.min).max(LIMITS.waitSeconds.max).optional(),
    }),
    result: ResponseResult,
  },
  cancel_ask: {
    description: "Withdraw an ask that is still open.",
    input: z.strictObject({ message_id: MessageId }),
    result: z.strictObject({ status: AskStatus }),
  },
  list_messages: {
    description: "List messages, newest first. Use it to recover state after a gap in events.",
    input: z.strictObject({
      channel: ChannelName.optional(),
      status: AskStatus.optional(),
      limit: z.int().min(1).max(LIMITS.listPageSize.max).optional(),
      cursor: z.string().min(1).max(256).optional(),
    }),
    result: z.strictObject({
      messages: z.array(Message),
      next_cursor: z.string().min(1).max(256).optional(),
    }),
  },
  list_channels: {
    description: "List the owner's channels.",
    input: z.strictObject({}),
    result: z.strictObject({ channels: z.array(Channel) }),
  },
} as const;

export type ToolName = keyof typeof TOOLS;
export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];
