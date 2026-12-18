const bindings = ["OWNER_EMAIL", "APNS_KEY_ID", "APNS_TEAM_ID", "APNS_PRIVATE_KEY"];
const targets = new Map([
  ["staging", { config: "stg", worker: "agi-sh-staging" }],
  ["production", { config: "prd", worker: "agi-sh" }],
]);

export async function syncSecrets([environment, ...selection], token, request) {
  if (environment === "--dry-run" && !selection.length) return bindings;
  const target = targets.get(environment);
  const names = selection.length ? selection : bindings;
  if (!target || names.some((name) => !bindings.includes(name))) {
    throw new Error("Usage: sync-secrets.sh --dry-run | (staging|production) [NAME ...]");
  }
  if (!token) throw new Error("Missing DOPPLER_TOKEN");

  async function send(url, options) {
    let response;
    try {
      response = await request(url, { ...options, redirect: "error" });
      if (response.ok) return await response.json();
    } catch {
      throw new Error(`Could not reach ${url.hostname} or decode its response`);
    }
    throw new Error(`${url.hostname} returned HTTP ${response.status}`);
  }

  const required = ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", ...names];
  const source = new URL("https://api.doppler.com/v3/configs/config/secrets/download");
  source.search = new URLSearchParams({
    project: "agi-sh",
    config: target.config,
    format: "json",
    secrets: required.join(","),
  });
  const values = await send(source, { headers: { Authorization: `Bearer ${token}` } });
  if (values.DOPPLER_PROJECT !== "agi-sh" || values.DOPPLER_CONFIG !== target.config) {
    throw new Error("Wrong Doppler project or config");
  }
  for (const name of required) {
    if (typeof values[name] !== "string" || !values[name].trim())
      throw new Error(`Missing ${name}`);
  }
  const account = values.CLOUDFLARE_ACCOUNT_ID;
  if (!/^[a-f0-9]{32}$/.test(account)) throw new Error("Invalid CLOUDFLARE_ACCOUNT_ID");
  const secrets = Object.fromEntries(
    names.map((name) => [name, { type: "secret_text", name, text: values[name] }]),
  );
  const result = await send(
    new URL(
      `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${target.worker}/secrets-bulk`,
    ),
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${values.CLOUDFLARE_API_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ secrets }),
    },
  );
  if (!result.success) throw new Error("Cloudflare rejected the update");
  return names;
}

if (import.meta.main) {
  try {
    const names = await syncSecrets(process.argv.slice(2), process.env.DOPPLER_TOKEN, fetch);
    console.log(names.join("\n"));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
