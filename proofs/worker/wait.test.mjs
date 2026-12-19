import assert from "node:assert/strict";
import { test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { serveWait } from "./wait.mjs";

for (const mode of ["quiet", "sse", "progress"]) {
  test(`local ${mode} timing fixture sends only the requested progress and returns open`, async (t) => {
    const { listener, url } = await serveWait(mode, () => {});
    t.after(() => listener.close());
    const client = new Client({ name: "test", version: "0" });
    t.after(() => client.close());
    await client.connect(new StreamableHTTPClientTransport(url));
    const reports = [];
    const start = performance.now();
    const result = await client.callTool(
      { name: "wait_for_response", arguments: { timeout_s: 1 } },
      { onprogress: ({ progress }) => reports.push(progress) },
    );
    assert.ok(performance.now() - start >= 990);
    assert.equal(result.content[0].text, '{"status":"open"}');
    assert.deepEqual(reports, mode === "progress" ? [0] : []);
    const fromBrowser = await fetch(url, { headers: { Origin: "https://example.invalid" } });
    assert.equal(fromBrowser.status, 403);
  });
}
