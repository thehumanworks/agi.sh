import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";

const input = z.strictObject({ token: z.string().regex(/^(?:[a-fA-F0-9]{2}){1,256}$/) });
const headers = { "Cache-Control": "no-store" };
const delayMs = 12_000;

export function createPush({
  now = Date.now,
  send = fetch,
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  log = (entry) => console.log(entry),
} = {}) {
  let cached;

  async function provider(env) {
    const { APNS_TEAM_ID: team, APNS_KEY_ID: kid, APNS_PRIVATE_KEY: pem } = env;
    if (!team || !kid || !pem) throw new Error("Missing push configuration");
    const iat = Math.floor(now() / 1000);
    if (
      cached?.team === team &&
      cached.kid === kid &&
      iat >= cached.iat &&
      iat - cached.iat < 2700
    ) {
      return cached.bearer;
    }
    const key = await importPKCS8(pem, "ES256");
    const bearer = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid })
      .setIssuer(team)
      .setIssuedAt(iat)
      .sign(key);
    cached = { team, kid, iat, bearer };
    return bearer;
  }

  async function deliver(token, bearer, id) {
    await pause(delayMs);
    const sent = now();
    const sentAt = new Date(sent).toISOString();
    let status = 0;
    try {
      const response = await send(`https://api.sandbox.push.apple.com/3/device/${token}`, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        headers: {
          authorization: `bearer ${bearer}`,
          "apns-id": id,
          "apns-topic": "sh.thehuman.agi",
          "apns-push-type": "alert",
          "apns-priority": "10",
          "apns-expiration": "0",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          aps: {
            alert: { title: "agi.sh test", body: `Sent at ${sentAt.slice(11, 23)} UTC.` },
            sound: "default",
          },
        }),
      });
      status = response.status;
      await response.body?.cancel();
    } catch {
      status = 0;
    }
    log({ event: "demo.push", id, sentAt, status, elapsedMs: now() - sent });
  }

  return async (request, env, ctx) => {
    if (request.method !== "GET" && request.method !== "POST") {
      return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, POST" } });
    }
    const bearer = await provider(env).catch(() => null);
    if (!bearer) return new Response(null, { status: 503, headers });
    if (request.method === "GET") return new Response(null, { status: 204, headers });
    if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") {
      return new Response(null, { status: 415, headers });
    }
    const result = input.safeParse(await request.json().catch(() => null));
    if (!result.success) return new Response(null, { status: 400, headers });
    const id = crypto.randomUUID();
    ctx.waitUntil(deliver(result.data.token, bearer, id));
    return Response.json({ id, delayMs }, { status: 202, headers });
  };
}
