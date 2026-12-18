// hegel profiles (spec 5.7, rule 4). PBT_PROFILE picks one; the default is dev.
import * as hegel from "@hegeldev/hegel";

const PROFILES = {
  dev: { testCases: 200 },
  ci: { testCases: 200, derandomize: true, database: hegel.Database.disabled },
  nightly: { testCases: 10_000 },
} as const;

for (const [name, settings] of Object.entries(PROFILES)) {
  hegel.registerProfile(name, settings);
}

const chosen = process.env.PBT_PROFILE ?? "dev";
if (!(chosen in PROFILES)) {
  throw new Error(
    `PBT_PROFILE is "${chosen}", expected one of: ${Object.keys(PROFILES).join(", ")}`,
  );
}
hegel.setDefaultProfile(chosen);
