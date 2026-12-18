import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { createRemoteJWKSet, jwtVerify } from "jose";

const issuer = "https://nothumanlabs.cloudflareaccess.com";
const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
const whoami = "https://agi.thehuman.sh/api/whoami";

async function owner(request, env) {
  const assertion = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!assertion || !env.ACCESS_AUD || !env.OWNER_EMAIL) return;
  try {
    const { payload } = await jwtVerify(assertion, keys, {
      issuer,
      audience: env.ACCESS_AUD,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub", "email"],
    });
    if (payload.email === env.OWNER_EMAIL) return { email: payload.email };
  } catch {
    return;
  }
}

function inspector(identity) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "agi.sh", version: "0.0.1" });
    server.registerResource("whoami", whoami, { mimeType: "application/json" }, () => ({
      contents: [{ uri: whoami, text: JSON.stringify(identity) }],
    }));
    return server;
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/healthz") {
      return new Response(env.COMMIT, { headers: { "Cache-Control": "no-store" } });
    }
    if (pathname === "/") return new Response("Hello from agi.sh");
    if (/^\/(mcp|api)(\/|$)/.test(pathname)) {
      const identity = await owner(request, env);
      if (!identity) return new Response("Unauthorized", { status: 401 });
      if (pathname === "/api/whoami" && request.method === "GET") {
        return Response.json(identity, { headers: { "Cache-Control": "no-store" } });
      }
      if (pathname === "/mcp") return inspector(identity).fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};
