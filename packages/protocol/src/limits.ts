/** The limits table from spec 4.9. Every schema takes its bounds from here. */
export const LIMITS = {
  channelName: { pattern: /^[a-z0-9-]{1,48}$/, maxLength: 48 },
  titleMaxLength: 120,
  bodyMaxLength: 4_000,
  fromLabelMaxLength: 80,
  choiceOptions: { min: 2, max: 10 },
  optionLabelMaxLength: 80,
  buttonLabelMaxLength: 24,
  textAnswerMaxLength: 2_000,
  agentHtmlMaxBytes: 64 * 1024,
  agentHtmlValuesMaxBytes: 16 * 1024,
  askDeadlineSeconds: { min: 1, default: 24 * 60 * 60, max: 7 * 24 * 60 * 60 },
  postsPerMinutePerOwner: 60,
  retentionDays: 30,
  /** The upper bound is provisional until the phase P measurements (spec 4.9). */
  waitSeconds: { min: 1, default: 50, max: 600 },
  listPageSize: { default: 50, max: 100 },
  idempotencyKey: { pattern: /^[A-Za-z0-9_.:-]{8,128}$/ },
} as const;
