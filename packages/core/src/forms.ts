import { type Form, type Response, responseSchemaFor } from "@agi/protocol";

export type Validation<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly string[] };

/**
 * Decide whether a response answers a form. Accepts any input, including
 * input that is not a response at all, and never throws.
 */
export function validateResponse(form: Form, response: unknown): Validation<Response> {
  const result = responseSchemaFor(form).safeParse(response);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    issues: result.error.issues.map(
      (issue) => `${issue.path.join(".") || "response"}: ${issue.message}`,
    ),
  };
}
