import * as z from "zod";

/** Every ID is a prefix, an underscore, and 26 Crockford base32 characters that sort by creation time. */
export const ID_PREFIXES = {
  message: "msg",
  response: "rsp",
  event: "evt",
  device: "dev",
  subscription: "sub",
} as const;

export type IdKind = keyof typeof ID_PREFIXES;

export const ID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const ID_BODY_LENGTH = 26;

export function idPattern(kind: IdKind): RegExp {
  return new RegExp(`^${ID_PREFIXES[kind]}_[${ID_ALPHABET}]{${ID_BODY_LENGTH}}$`);
}

export const MessageId = z.string().regex(idPattern("message"));
export const ResponseId = z.string().regex(idPattern("response"));
export const EventId = z.string().regex(idPattern("event"));
export const DeviceId = z.string().regex(idPattern("device"));
export const SubscriptionId = z.string().regex(idPattern("subscription"));
