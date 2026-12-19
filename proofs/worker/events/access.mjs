import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { auth, extractWWWAuthenticateParams } from "@modelcontextprotocol/client";

const origin = "https://agi.thehuman.sh";
const issuer = "https://nothumanlabs.cloudflareaccess.com";

function openBrowser(url) {
  return promisify(execFile)(process.platform === "darwin" ? "open" : "xdg-open", [url.href]);
}

export async function signIn(open = openBrowser, path = "/mcp") {
  assert.ok(path === "/mcp" || path === "/mcp/demo");
  const serverUrl = new URL(path, origin);
  const challenge = await fetch(serverUrl, { redirect: "error" });
  assert.equal(challenge.status, 401);
  const { resourceMetadataUrl } = extractWWWAuthenticateParams(challenge);
  assert.equal(resourceMetadataUrl?.origin, origin);

  const state = crypto.randomUUID();
  const callback = Promise.withResolvers();
  const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://127.0.0.1");
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET" || pathname !== "/callback" || searchParams.get("state") !== state) {
      res.writeHead(400).end("Invalid callback.");
      return;
    }
    res.end("Return to your terminal.");
    callback.resolve(searchParams);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const redirectUrl = `http://127.0.0.1:${server.address().port}/callback`;
  const store = {};
  const provider = {
    redirectUrl,
    clientMetadata: {
      client_name: path === "/mcp" ? "agi.sh events proof" : "agi.sh iPhone demo",
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: "none",
    },
    state: () => state,
    clientInformation: () => store.client,
    saveClientInformation: (value) => {
      store.client = value;
    },
    tokens: () => store.tokens,
    saveTokens: (value) => {
      store.tokens = value;
    },
    codeVerifier: () => store.verifier,
    saveCodeVerifier: (value) => {
      store.verifier = value;
    },
    discoveryState: () => store.discovery,
    saveDiscoveryState: (value) => {
      store.discovery = value;
    },
    redirectToAuthorization(url) {
      assert.equal(url.origin, issuer);
      return open(url);
    },
    sdkLogger: {},
  };
  const options = {
    serverUrl,
    resourceMetadataUrl,
    fetchFn(input, init) {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.ok(url.origin === issuer || url.origin === origin);
      return fetch(input, { ...init, redirect: "error" });
    },
  };
  let timeout;
  try {
    assert.equal(await auth(provider, options), "REDIRECT");
    timeout = setTimeout(() => callback.reject(new Error("Access timed out")), 180_000);
    const params = await callback.promise;
    const code = params.get("code");
    assert.ok(code && !params.has("error"));
    const result = await auth(provider, {
      ...options,
      authorizationCode: code,
      iss: params.get("iss") ?? undefined,
    });
    assert.equal(result, "AUTHORIZED");
    assert.ok(store.tokens.access_token);
    return { origin, headers: { Authorization: `Bearer ${store.tokens.access_token}` } };
  } finally {
    clearTimeout(timeout);
    server.close();
  }
}
