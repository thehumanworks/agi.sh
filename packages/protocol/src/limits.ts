export const LIMITS = {
  channelName: { pattern: /^[a-z0-9-]{1,48}$/, maxLength: 48 },
  titleMaxLength: 120,
  bodyMaxLength: 4_000,
  choiceOptions: { min: 2, max: 10 },
  textAnswerMaxLength: 2_000,
  agentHtmlMaxBytes: 64 * 1024,
  agentHtmlValuesMaxBytes: 16 * 1024,
  askDeadlineSeconds: { default: 24 * 60 * 60, max: 7 * 24 * 60 * 60 },
  postsPerMinutePerOwner: 60,
  retentionDays: 30,
  waitDefaultSeconds: 50,
} as const;
