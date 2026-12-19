import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { EventsExtension } from "@modelcontextprotocol/server/ext/events";
import { Webhook } from "standardwebhooks";
import { z } from "zod";
import plugin from "../codex/plugins/agi-sh-demo/mcp.json" with { type: "json" };

const url = "https://receiver.example.com/demo";
const name = "demo.tick";
const params = { name, arguments: {}, delivery: { mode: "webhook", url } };
const version = "2026-07-28";
const headers = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};

function fixture({ wrongEcho = false, failOnce = false } = {}) {
  const secret = `whsec_${randomBytes(32).toString("base64")}`;
  const receiver = new Webhook(secret);
  const challenges = [];
  const attempts = [];
  const accepted = [];
  const events = new EventsExtension({
    webhookTtlMs: 60_000,
    webhookRetryDelaysMs: [20],
    getPrincipal: () => "fixture-owner",
    async webhookSender(request) {
      assert.equal(request.url, url);
      const id = request.headers["webhook-id"];
      const subscription = request.headers["X-MCP-Subscription-Id"];
      const event = receiver.verify(request.body, request.headers);
      if (event.type === "verification") {
        assert.ok(event.challenge);
        challenges.push({ id, subscription });
        const challenge = wrongEcho ? "unrelated" : event.challenge;
        return { status: 200, body: JSON.stringify({ challenge }) };
      }
      assert.equal(subscription, challenges[0].subscription);
      assert.notEqual(id, event.eventId);
      assert.equal(event.name, name);
      attempts.push({ id, eventId: event.eventId });
      const timestamp = new Date();
      const draft = {
        ...request.headers,
        "webhook-id": event.eventId,
        "webhook-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
        "webhook-signature": new Webhook(secret).sign(event.eventId, timestamp, request.body),
      };
      assert.throws(() => receiver.verify(`${request.body} `, draft));
      const body = receiver.verify(request.body, draft);
      assert.equal(body.eventId, draft["webhook-id"]);
      if (failOnce && attempts.length === 1) return { status: 503, body: "" };
      accepted.push(body);
      return { status: 204, body: "" };
    },
  });
  const tick = events.registerEvent(name, {
    inputSchema: z.strictObject({}),
    payloadSchema: z.strictObject({ id: z.string() }),
    emitOnly: true,
    replay: false,
  });
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "agi.sh", version: "0.0.1" }, { extensions: [events] });
    server.registerTool("ping", { description: "Check the demo connection" }, () => ({
      content: [{ type: "text", text: "pong" }],
    }));
    return server;
  });
  const send = (method, args, extra) =>
    handler.fetch(
      new Request(plugin.mcpServers.agi.url, {
        method: "POST",
        headers: { ...headers, ...extra },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: args }),
      }),
    );
  async function call(method, args = {}) {
    const response = await send(
      method,
      {
        ...args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientInfo": { name: "scripted-receiver", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": { events: {} },
        },
      },
      {
        "Mcp-Protocol-Version": version,
        "Mcp-Method": method,
        ...(args.name ? { "Mcp-Name": args.name } : {}),
      },
    );
    assert.equal(response.status, 200);
    return response.json();
  }
  return {
    challenges,
    attempts,
    accepted,
    call,
    async legacy() {
      const response = await send("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: { events: {} },
        clientInfo: { name: "scripted-receiver", version: "1" },
      });
      return JSON.parse((await response.text()).split("data: ")[1]).result;
    },
    subscribe: () =>
      call("events/subscribe", {
        ...params,
        delivery: { ...params.delivery, secret },
        cursor: null,
      }),
    stop: () => call("events/unsubscribe", params),
    async fire(id) {
      await tick.emit({ eventId: `tick-${id}`, data: { id } });
      await events.settled({ signal: AbortSignal.timeout(3000) });
    },
  };
}

test("the plugin targets the toy server; neither SDK capability response advertises draft events", async () => {
  assert.deepEqual(plugin.mcpServers, {
    agi: { type: "streamable-http", url: "https://agi.thehuman.sh/mcp" },
  });
  const { legacy, call } = fixture();
  const old = await legacy();
  assert.equal(old.capabilities.events, undefined);
  const { result } = await call("server/discover");
  assert.equal(result.capabilities.events, undefined);
  assert.deepEqual(result.capabilities.extensions["io.modelcontextprotocol/events"], {});
  assert.equal(result.resultType, "complete");
  const list = await call("events/list");
  assert.equal(list.result.events[0].name, name);
  assert.ok(list.result.events[0].delivery.includes("webhook"));
});

test("a reference receiver verifies the challenge and three manually signed draft ticks, then stops", async () => {
  const check = fixture();
  const { result } = await check.subscribe();
  assert.ok(result.id && result.refreshBefore);
  assert.equal(result.cursor, null);
  assert.equal(result.truncated, false);
  assert.equal(check.challenges.length, 1);
  assert.equal(check.challenges[0].subscription, result.id);
  assert.equal((await check.subscribe()).result.id, result.id);
  assert.equal(check.challenges.length, 1);
  for (const id of ["1", "2", "3"]) {
    await check.fire(id);
    const event = check.accepted.at(-1);
    assert.equal(event.eventId, `tick-${id}`);
    assert.deepEqual(event.data, { id });
    assert.equal(event.cursor, null);
    assert.ok(Number.isFinite(Date.parse(event.timestamp)));
    const ping = await check.call("tools/call", { name: "ping", arguments: {} });
    assert.equal(ping.result.content[0].text, "pong");
  }
  assert.equal((await check.stop()).result.resultType, "complete");
  await check.fire("4");
  assert.equal(check.accepted.length, 3);
  assert.equal(check.attempts.length, 3);
  assert.equal(new Set([...check.challenges, ...check.attempts].map((entry) => entry.id)).size, 4);
});

test("a wrong echo blocks events and exposes the SDK callback error code", async () => {
  const check = fixture({ wrongEcho: true });
  const { error } = await check.subscribe();
  assert.equal(error.code, -32027);
  assert.equal(error.data.reason, "challenge_failed");
  await check.fire("1");
  assert.equal(check.attempts.length, 0);
});

test("the reference receiver can acknowledge a retry of the same tick", async () => {
  const check = fixture({ failOnce: true });
  assert.ok((await check.subscribe()).result.id);
  await check.fire("retry");
  await check.stop();
  assert.equal(check.attempts.length, 2);
  assert.deepEqual(check.attempts[0], check.attempts[1]);
  assert.equal(check.accepted.length, 1);
});
