import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";

const revision = "2026-07-28";
export const name = "demo.tick";

export async function connect({ origin, headers }, observe) {
  const events = new EventsClientExtension();
  const client = new Client(
    { name: "agi.sh-proof", version: "0.0.1" },
    { extensions: [events], versionNegotiation: { mode: { pin: revision } } },
  );
  const transport = new StreamableHTTPClientTransport(new URL("/mcp", origin), {
    requestInit: { headers, redirect: "error" },
  });
  try {
    await client.connect(transport);
    assert.equal(client.getNegotiatedProtocolVersion(), revision);
    assert.ok(events.supported);
    const receive = transport.onmessage;
    transport.onmessage = (message) => {
      receive(message);
      if (message.method) observe?.(message);
    };
    return { client, events };
  } catch (error) {
    await client.close();
    throw error;
  }
}

export async function fire({ origin, headers }) {
  const result = await fetch(new URL("/api/demo/fire", origin), {
    method: "POST",
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(result.status, 201);
  const { id } = await result.json();
  assert.match(id, /^[1-9]\d*$/);
  return id;
}
