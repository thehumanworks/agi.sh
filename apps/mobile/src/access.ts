import type { FetchRequestInit } from "expo/fetch";

const issuer = "https://nothumanlabs.cloudflareaccess.com";
const oauth = `${issuer}/cdn-cgi/access/oauth`;
const resource = "https://agi.thehuman.sh/api/whoami";
const redirectUri = "sh.thehuman.agi:/oauth/callback";

type Grant = {
  clientId: string;
  access: string;
  refresh: string;
  expiresAt: number;
};

type Device = {
  read: () => Promise<string | null>;
  write: (value: string) => Promise<void>;
  remove: () => Promise<void>;
  fetch: (url: string, init: FetchRequestInit) => Promise<Response>;
  authorize: (request: {
    clientId: string;
    authorizationEndpoint: string;
    redirectUri: string;
    resource: string;
  }) => Promise<{ url: string; state: string; verifier: string } | null>;
  now: () => number;
};

function required(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw new Error("Missing Access field");
  return value;
}

function callback(url: string, state: string) {
  const params = new URL(url).searchParams;
  if (
    !url.startsWith(`${redirectUri}?`) ||
    url.includes("#") ||
    params.has("error") ||
    params.has("access_token") ||
    params.getAll("state").length !== 1 ||
    params.get("state") !== required(state) ||
    params.getAll("code").length !== 1 ||
    params.getAll("iss").length > 1 ||
    (params.has("iss") && params.get("iss") !== issuer)
  ) {
    throw new Error("Invalid Access callback");
  }
  return required(params.get("code"));
}

export function createAccess(device: Device) {
  function request(url: string, init: FetchRequestInit) {
    return device.fetch(url, {
      ...init,
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  }

  function form(endpoint: "token" | "revoke", fields: Record<string, string>) {
    return request(`${oauth}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    });
  }

  async function exchange(clientId: string, fields: Record<string, string>) {
    const start = device.now();
    const response = await form("token", { client_id: clientId, resource, ...fields });
    const token = await response.json();
    if (!response.ok) {
      if (fields.grant_type === "refresh_token" && token.error === "invalid_grant") {
        await device.remove();
        return null;
      }
      throw new Error("Access exchange failed");
    }
    if (
      required(token.token_type).toLowerCase() !== "bearer" ||
      !Number.isSafeInteger(token.expires_in) ||
      token.expires_in <= 0
    ) {
      throw new Error("Invalid Access grant");
    }
    const grant: Grant = {
      clientId,
      access: required(token.access_token),
      refresh: required(token.refresh_token ?? fields.refresh_token),
      expiresAt: start + token.expires_in * 1000,
    };
    await device.write(JSON.stringify(grant));
    return grant;
  }

  async function read() {
    const value = await device.read();
    if (!value) return null;
    const grant: Grant = JSON.parse(value);
    required(grant.clientId);
    required(grant.access);
    required(grant.refresh);
    if (!Number.isSafeInteger(grant.expiresAt)) throw new Error("Invalid expiry");
    return grant;
  }

  async function authorized(grant: Grant | null, url: string, init: FetchRequestInit) {
    if (!grant) return null;
    const refresh = () =>
      exchange(grant.clientId, { grant_type: "refresh_token", refresh_token: grant.refresh });
    const get = (current: Grant) =>
      request(url, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${current.access}` },
      });
    const expiring = device.now() + 15_000 >= grant.expiresAt;
    const current = expiring ? await refresh() : grant;
    if (!current) return null;
    let response = await get(current);
    if (response.status === 401 && !expiring) {
      const next = await refresh();
      if (!next) return null;
      response = await get(next);
    }
    if (response.status === 401 || response.status === 403) {
      await device.remove();
      return null;
    }
    return response;
  }

  async function whoami(grant: Grant | null) {
    const response = await authorized(grant, resource, {});
    if (!response) return null;
    if (!response.ok) throw new Error("Could not verify identity");
    return required((await response.json()).email);
  }

  async function signIn() {
    const registration = await request(`${oauth}/registration`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "agi.sh for iPhone",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    });
    if (!registration.ok) throw new Error("Access registration failed");
    const client = await registration.json();
    if (
      client.token_endpoint_auth_method !== "none" ||
      client.redirect_uris?.length !== 1 ||
      client.redirect_uris[0] !== redirectUri
    ) {
      throw new Error("Invalid Access registration");
    }
    const clientId = required(client.client_id);
    const result = await device.authorize({
      clientId,
      authorizationEndpoint: `${oauth}/authorization`,
      redirectUri,
      resource,
    });
    if (!result) return null;
    const grant = await exchange(clientId, {
      grant_type: "authorization_code",
      code: callback(result.url, result.state),
      code_verifier: required(result.verifier),
      redirect_uri: redirectUri,
    });
    return whoami(grant);
  }

  async function signOut() {
    const grant = await read().catch(() => null);
    await device.remove();
    const revocations = grant
      ? [grant.refresh, grant.access].map((token) =>
          form("revoke", { client_id: grant.clientId, token }),
        )
      : [];
    const results = await Promise.allSettled([...revocations, request(resource, {})]);
    const check = results.pop();
    return {
      unauthorized: check?.status === "fulfilled" && check.value.status === 401,
      revoked: results.every((r) => r.status === "fulfilled" && r.value.ok),
    };
  }

  let pending = Promise.resolve();
  function serialize<T>(run: () => Promise<T>) {
    const result = pending.then(run);
    pending = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  return {
    asks: (id?: string, body?: unknown, key?: string) =>
      serialize(async () => {
        const url =
          "https://agi.thehuman.sh/api/demo/asks" +
          (id ? `/${encodeURIComponent(id)}/response` : "");
        return authorized(
          await read(),
          url,
          body
            ? {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  ...(key ? { "Idempotency-Key": key } : {}),
                },
                body: JSON.stringify(body),
              }
            : {},
        );
      }),
    push: (token?: string) =>
      serialize(async () =>
        authorized(
          await read(),
          "https://agi.thehuman.sh/api/demo/push",
          token === undefined
            ? {}
            : {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token }),
              },
        ),
      ),
    signIn: () => serialize(signIn),
    check: () => serialize(async () => whoami(await read())),
    signOut: () => serialize(signOut),
  };
}
