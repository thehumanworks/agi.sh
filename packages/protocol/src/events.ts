import * as z from "zod";
import { ASK_FINAL_STATES } from "./ask-machine.ts";
import { MessageId } from "./ids.ts";
import { ChannelName } from "./messages.ts";

/** The one event type (spec 4.5). Its payload carries identifiers only. */
export const ASK_RESOLVED = {
  name: "ask.resolved",
  description: "An ask was answered, expired or cancelled. Fetch the result with get_response.",
  arguments: z.strictObject({
    channel: ChannelName.optional(),
    message_id: MessageId.optional(),
  }),
  payload: z.strictObject({
    message_id: MessageId,
    channel: ChannelName,
    outcome: z.enum(ASK_FINAL_STATES),
  }),
} as const;

export type AskResolvedArguments = z.infer<typeof ASK_RESOLVED.arguments>;
export type AskResolvedPayload = z.infer<typeof ASK_RESOLVED.payload>;

/** Whether a subscription with these arguments should receive this event. */
export function matchesSubscription(
  args: AskResolvedArguments,
  payload: AskResolvedPayload,
): boolean {
  return (
    (args.channel === undefined || args.channel === payload.channel) &&
    (args.message_id === undefined || args.message_id === payload.message_id)
  );
}
