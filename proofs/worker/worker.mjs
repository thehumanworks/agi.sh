import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { EventsExtension } from "@modelcontextprotocol/server/ext/events";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { createDemoAsks, isAskPath } from "./asks.mjs";
import { createPush } from "./push.mjs";
import { TickLog } from "./ticks.mjs";

const issuer = "https://nothumanlabs.cloudflareaccess.com";
const keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
const whoami = "https://agi.thehuman.sh/api/whoami";
const push = createPush();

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
    if (payload.email === env.OWNER_EMAIL && typeof payload.sub === "string") return payload.sub;
  } catch {
    return;
  }
}

function mcp(email, ticks) {
  const events = new EventsExtension({
    checkIntervalMs: 500,
    defaultNextPollMs: 1000,
    heartbeatMs: 10_000,
  });
  events.registerEvent("demo.tick", {
    description: "A tick fired by the owner",
    inputSchema: z.strictObject({}),
    payloadSchema: z.strictObject({ id: z.string() }),
    check: ({ maxEvents }, _, cursor) => ticks.read(cursor, maxEvents),
  });
  return createMcpHandler(() => {
    const server = new McpServer({ name: "agi.sh", version: "0.0.1" }, { extensions: [events] });
    server.registerTool("ping", { description: "Check the demo connection" }, () => ({
      content: [{ type: "text", text: "pong" }],
    }));
    server.registerResource("whoami", whoami, { mimeType: "application/json" }, () => ({
      contents: [{ uri: whoami, text: JSON.stringify({ email }) }],
    }));
    return server;
  });
}

export class Demo {
  constructor(state, env) {
    this.state = state;
    this.ticks = new TickLog(state.storage.sql);
    this.handler = mcp(env.OWNER_EMAIL, this.ticks);
  }

  fetch(request) {
    const { pathname } = new URL(request.url);
    if (isAskPath(pathname)) {
      this.asks ??= createDemoAsks(this.state);
      return this.asks(request, pathname);
    }
    if (pathname === "/api/demo/fire" && request.method === "POST") {
      const id = this.ticks.fire(new Date().toISOString());
      return Response.json({ id }, { status: 201, headers: { "Cache-Control": "no-store" } });
    }
    return this.handler.fetch(request);
  }
}

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === "/healthz") {
      return new Response(env.COMMIT, { headers: { "Cache-Control": "no-store" } });
    }
    if (
      request.method === "GET" &&
      /^\/\.well-known\/oauth-protected-resource\/mcp(?:\/demo)?$/.test(pathname)
    ) {
      return Response.json({
        resource: pathname.endsWith("/demo")
          ? "https://agi.thehuman.sh/mcp/demo"
          : "https://agi.thehuman.sh/mcp",
        authorization_servers: [issuer],
      });
    }
    if (pathname === "/") return new Response("Hello from agi.sh");
    if (/^\/(mcp|api)(\/|$)/.test(pathname)) {
      const subject = await owner(request, env);
      if (!subject) return new Response("Unauthorized", { status: 401 });
      if (pathname === "/api/demo/push") return push(request, env, ctx);
      if (pathname === "/api/whoami" && request.method === "GET") {
        return Response.json(
          { email: env.OWNER_EMAIL },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      const method = request.headers.get("Mcp-Method");
      if (pathname === "/mcp" && method !== "events/poll" && method !== "events/stream") {
        return mcp(env.OWNER_EMAIL).fetch(request);
      }
      if (
        pathname === "/mcp" ||
        isAskPath(pathname) ||
        (pathname === "/api/demo/fire" && request.method === "POST")
      ) {
        return env.DEMO.getByName(subject).fetch(request);
      }
    }
    return new Response("Not found", { status: 404 });
  },
};
