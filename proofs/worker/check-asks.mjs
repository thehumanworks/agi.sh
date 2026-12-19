import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Message } from "../../packages/protocol/src/index.ts";
import { connect, fire } from "./events/client.mjs";
import { localWorker } from "./events/local.mjs";

const target = await localWorker();
const path = "/api/demo/asks";
const { origin, headers, sign } = target;
const other = { "Cf-Access-Jwt-Assertion": await sign("other") };
const input = { title: "Demo", channel: "test", form: { kind: "approve", allow_comment: true } };
const answer = { decision: "approved", comment: "Only a proof" };
const request = async (url, body, key, identity = headers, status = 200) => {
  const response = await fetch(new URL(url, origin), {
    method: body === undefined ? "GET" : "POST",
    body: JSON.stringify(body),
    headers: {
      ...identity,
      "Content-Type": "application/json",
      ...(key && { "Idempotency-Key": key }),
    },
  });
  assert.equal(response.status, status, `${url}: ${response.status} expected ${status}`);
  if (status !== 401) {
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const result = await response.json();
    if (result.kind) Message.parse(result);
    return result;
  }
};
const client = new Client(
  { name: "proof", version: "0.0.1" },
  {
    versionNegotiation: { mode: { pin: "2026-07-28" } },
  },
);
const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, result.content[0]?.text);
  assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
  return result.structuredContent;
};
try {
  for (const url of [path, `${path}/id`, `${path}/id/response`, "/mcp/demo"]) {
    await request(url, undefined, undefined, {}, 401);
    await request(url, {}, undefined, {}, 401);
  }
  assert.equal(await fire(target), "1");
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp/demo", origin), {
      requestInit: { headers, redirect: "error" },
    }),
  );
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), [
    "get_response",
    "list_messages",
    "ping",
    "post_ask",
  ]);
  assert.equal((await client.callTool({ name: "ping" })).content[0].text, "pong");
  const { message_id, expires_at } = await call("post_ask", input);
  const url = `${path}/${message_id}`;
  const open = await request(url);
  assert.equal(open.id, message_id);
  assert.equal(open.expires_at, expires_at);
  assert.deepEqual(await call("get_response", { message_id }), { status: "open" });
  assert.deepEqual(await request(path), { messages: [open] });
  assert.deepEqual(await request(path, undefined, undefined, other), { messages: [] });
  await request(url, undefined, undefined, other, 404);
  await request(`${url}/response`, answer, "different", other, 404);
  console.log(
    "PASS signed identities isolated; anonymous GET + POST denied; MCP 4 tools, ping, post, open",
  );
  await request(path, { ...input, status: "answered" }, undefined, headers, 400);
  await request(`${url}/response`, answer, undefined, headers, 400);
  await request(`${url}/response`, { text: "no" }, "abcd1234", headers, 400);
  const answered = await request(`${url}/response`, answer, "abcd1234");
  assert.deepEqual(answered, { ...open, status: "answered", response: answer });
  assert.deepEqual(await request(`${url}/response`, { decision: "denied" }, "abcd1234"), answered);
  await request(`${url}/response`, answer, "different", headers, 409);
  assert.deepEqual(await call("get_response", { message_id }), {
    status: "answered",
    response: answer,
  });
  assert.deepEqual(await call("list_messages"), { messages: [answered] });
  console.log("PASS form + input validation, required key, replay, conflict, MCP poll and list");
  const created = [];
  for (const [form, response] of [
    [
      {
        kind: "choice",
        options: [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
        ],
      },
      { selected: ["b"] },
    ],
    [{ kind: "text" }, { text: "apple" }],
    [{ kind: "approve" }, { decision: "denied" }],
  ]) {
    const ask = await request(path, { ...input, form }, undefined, headers, 201);
    const result = await request(`${path}/${ask.id}/response`, response, crypto.randomUUID());
    assert.deepEqual(result.response, response);
    created.unshift(result);
  }
  for (let i = 0; i < 18; i++)
    created.unshift(await request(path, { ...input, title: `Ask ${i}` }, undefined, headers, 201));
  assert.deepEqual(await request(path), { messages: created.slice(0, 20) });
  assert.equal(await fire(target), "2");
  const original = await connect(target);
  try {
    assert.deepEqual(
      (await original.client.listTools()).tools.map((t) => t.name),
      ["ping"],
    );
  } finally {
    await original.client.close();
  }
  console.log(
    "PASS approved/denied, choice, text; newest 20; original /mcp and tick counter unchanged",
  );
} finally {
  await client.close();
  await target.close();
}
