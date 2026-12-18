import * as z from "zod";
import { LIMITS } from "./limits.ts";

const ButtonLabel = z.string().min(1).max(LIMITS.buttonLabelMaxLength);
const OptionId = z.string().regex(/^[a-z0-9_-]{1,32}$/);

export const ApproveForm = z.strictObject({
  kind: z.literal("approve"),
  approve_label: ButtonLabel.optional(),
  deny_label: ButtonLabel.optional(),
  allow_comment: z.boolean().optional(),
});

export const ChoiceOption = z.strictObject({
  id: OptionId,
  label: z.string().min(1).max(LIMITS.optionLabelMaxLength),
});

export const ChoiceForm = z.strictObject({
  kind: z.literal("choice"),
  options: z
    .array(ChoiceOption)
    .min(LIMITS.choiceOptions.min)
    .max(LIMITS.choiceOptions.max)
    .refine((options) => new Set(options.map((option) => option.id)).size === options.length, {
      error: "option ids must be unique",
    }),
  multiple: z.boolean().optional(),
});

export const TextForm = z.strictObject({
  kind: z.literal("text"),
  placeholder: z.string().max(LIMITS.titleMaxLength).optional(),
  multiline: z.boolean().optional(),
  max_length: z.int().min(1).max(LIMITS.textAnswerMaxLength).optional(),
});

/** The ready-made forms of release 1 (spec 4.5). */
export const Form = z.discriminatedUnion("kind", [ApproveForm, ChoiceForm, TextForm]);
export type Form = z.infer<typeof Form>;

export const ApproveResponse = z.strictObject({
  decision: z.enum(["approved", "denied"]),
  comment: z.string().min(1).max(LIMITS.textAnswerMaxLength).optional(),
});

export const ChoiceResponse = z.strictObject({
  selected: z.array(OptionId).min(1).max(LIMITS.choiceOptions.max),
});

export const TextResponse = z.strictObject({
  text: z.string().min(1).max(LIMITS.textAnswerMaxLength),
});

/** Any stored response. Whether it fits a particular form is decided by responseSchemaFor. */
export const Response = z.union([ApproveResponse, ChoiceResponse, TextResponse]);
export type Response = z.infer<typeof Response>;

/** The exact schema a response must satisfy to answer the given form. */
export function responseSchemaFor(form: Form): z.ZodType<Response> {
  switch (form.kind) {
    case "approve":
      return form.allow_comment === true
        ? ApproveResponse
        : ApproveResponse.omit({ comment: true }).strict();
    case "choice": {
      const ids = new Set(form.options.map((option) => option.id));
      const max = form.multiple === true ? form.options.length : 1;
      return z.strictObject({
        selected: z
          .array(OptionId)
          .min(1)
          .max(max)
          .refine((selected) => new Set(selected).size === selected.length, {
            error: "an option may be selected once",
          })
          .refine((selected) => selected.every((id) => ids.has(id)), {
            error: "every selected id must be one of the form's options",
          }),
      });
    }
    case "text":
      return z.strictObject({
        text: z
          .string()
          .min(1)
          .max(form.max_length ?? LIMITS.textAnswerMaxLength),
      });
  }
}
