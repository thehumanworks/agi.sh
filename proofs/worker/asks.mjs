import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  createId,
  createStore,
  durableObjectSql,
  migrate,
  validateResponse,
} from "../../packages/core/src/index.ts";
import { IdempotencyKey, LIMITS, TOOLS } from "../../packages/protocol/src/index.ts";

const route = /^\/api\/demo\/asks(?:\/([^/]+)(\/response)?)?$/;
const postInput = TOOLS.post_ask.input.pick({
  title: true,
  body: true,
  channel: true,
  form: true,
  from: true,
});

export function isAskPath(pathname) {
  return pathname === "/mcp/demo" || route.test(pathname);
}

function json(value, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

function newId(kind, now = Date.now()) {
  return createId(kind, now, crypto.getRandomValues(new Uint8Array(10)));
}

function demoMcp(post, get, list) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: "agi.sh-demo", version: "0.0.1" });
    function tool(name, inputSchema, run) {
      const { description, result: outputSchema } = TOOLS[name];
      server.registerTool(name, { description, inputSchema, outputSchema }, (args) => {
        const result = run(args);
        if (!result) return { isError: true, content: [{ type: "text", text: "Ask not found" }] };
        return {
          structuredContent: result,
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      });
    }
    tool("post_ask", postInput, (input) => {
      const { id, expires_at } = post(input);
      return { message_id: id, expires_at };
    });
    tool("get_response", TOOLS.get_response.input, ({ message_id }) => {
      const ask = get(message_id);
      if (!ask) return;
      return ask.response ? { status: ask.status, response: ask.response } : { status: ask.status };
    });
    tool("list_messages", z.strictObject({}), list);
    server.registerTool("ping", { description: "Check the demo connection" }, () => ({
      content: [{ type: "text", text: "pong" }],
    }));
    return server;
  });
}

export function createDemoAsks(state) {
  const sql = durableObjectSql(state.storage);
  migrate(sql);
  const owner = state.id.toString();
  const store = createStore(sql, owner);

  function post(input) {
    const now = Date.now();
    const ask = {
      ...input,
      kind: "ask",
      id: newId("message", now),
      status: "open",
      priority: "normal",
      created_at: new Date(now).toISOString(),
      expires_at: new Date(now + LIMITS.askDeadlineSeconds.default * 1000).toISOString(),
    };
    if (!store.post(ask)) throw new Error("Duplicate message ID");
    return ask;
  }

  function get(id) {
    const ask = store.get(id);
    if (ask?.kind !== "ask") return;
    if (ask.status === "open" && Date.parse(ask.expires_at) <= Date.now()) {
      store.apply(id, { operation: "expire" }, newId("event"));
      return store.get(id);
    }
    return ask;
  }

  function list() {
    const rows = sql.exec(
      "SELECT id FROM messages WHERE owner = ? AND status IS NOT NULL ORDER BY rowid DESC LIMIT 20",
      owner,
    );
    return { messages: rows.map(({ id }) => get(id)) };
  }

  const mcp = demoMcp(post, get, list);
  return async (request, pathname) => {
    if (pathname === "/mcp/demo") return mcp.fetch(request);
    const [, id, answering] = route.exec(pathname);
    const missing = () => json({ error: "Ask not found" }, 404);
    if (request.method === "GET" && !answering) {
      if (!id) return json(list());
      const ask = get(id);
      return ask ? json(ask) : missing();
    }
    if (request.method !== "POST" || (id && !answering)) return missing();
    if (!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type"))) {
      return json({ error: "Expected application/json" }, 415);
    }
    const body = await request.json().catch(() => undefined);
    if (!id) {
      const input = postInput.safeParse(body);
      return input.success ? json(post(input.data), 201) : json({ error: "Invalid ask" }, 400);
    }
    const ask = get(id);
    if (!ask) return missing();
    const key = IdempotencyKey.safeParse(request.headers.get("Idempotency-Key"));
    if (!key.success) return json({ error: "Invalid Idempotency-Key" }, 400);
    const answer = validateResponse(ask.form, body);
    if (!answer.ok) return json({ error: "Invalid answer" }, 400);
    const command = { operation: "answer", response: answer.value, idempotencyKey: key.data };
    if (store.apply(id, command, newId("event")) === "rejected") {
      return json({ error: "Ask already resolved" }, 409);
    }
    return json(store.get(id));
  };
}
