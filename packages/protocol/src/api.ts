import * as z from "zod";
import { Response } from "./forms.ts";
import { DeviceId } from "./ids.ts";
import { Title } from "./messages.ts";

/** Request and response bodies of the phone API (spec 4.6) that are not already tool schemas. */
export const API = {
  answer: {
    method: "POST",
    path: "/api/v1/messages/{id}/response",
    body: Response,
  },
  registerDevice: {
    method: "POST",
    path: "/api/v1/devices",
    body: z.strictObject({
      apns_token: z.string().regex(/^[0-9a-f]{64,200}$/),
      environment: z.enum(["development", "production"]),
    }),
    result: z.strictObject({ id: DeviceId }),
  },
  patchChannel: {
    method: "PATCH",
    path: "/api/v1/channels/{name}",
    body: z
      .strictObject({
        title: Title.optional(),
        muted: z.boolean().optional(),
        archived: z.boolean().optional(),
      })
      .refine((patch) => Object.keys(patch).length > 0, { error: "give at least one field" }),
  },
} as const;

/** The one error format, after RFC 9457. */
export const Problem = z.strictObject({
  type: z.string().min(1),
  title: z.string().min(1),
  status: z.int().min(400).max(599),
  detail: z.string().optional(),
});
export type Problem = z.infer<typeof Problem>;
