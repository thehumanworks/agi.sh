import { once } from "node:events";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { LIMITS } from "../../packages/protocol/src/limits.ts";

export async function serveWait(mode, log = console.log) {
  if (!["quiet", "sse", "progress"].includes(mode)) {
    throw new Error("Expected quiet, sse or progress");
  }
  const mcp = createMcpHandler(
    () => {
      const server = new McpServer({ name: "agi.sh-wait-proof", version: "0.0.1" });
      server.registerTool(
        "wait_for_response",
        {
          description:
            "Wait for the requested number of seconds and return open. Local timing fixture only.",
          inputSchema: z.strictObject({
            timeout_s: z.int().min(LIMITS.waitSeconds.min).max(LIMITS.waitSeconds.max),
          }),
        },
        async ({ timeout_s }, { mcpReq }) => {
          const start = performance.now();
          const progressToken = mcpReq._meta?.progressToken;
          log(
            "wait",
            timeout_s,
            "seconds",
            mode,
            "progress requested",
            progressToken !== undefined,
          );
          const until = (seconds) =>
            sleep(start + seconds * 1000 - performance.now(), undefined, { signal: mcpReq.signal });
          if (mode === "progress" && progressToken !== undefined) {
            for (let progress = 0; progress < timeout_s; progress += 25) {
              if (progress) await until(progress);
              await mcpReq.notify({
                method: "notifications/progress",
                params: { progressToken, progress, total: timeout_s },
              });
            }
          }
          await until(timeout_s);
          log("open after", Math.round(performance.now() - start), "ms");
          return { content: [{ type: "text", text: JSON.stringify({ status: "open" }) }] };
        },
      );
      return server;
    },
    { responseMode: mode === "sse" ? "sse" : "auto", logger: {} },
  );
  const listener = createServer(async (req, res) => {
    if (req.url !== "/wait" || req.headers.host !== url.host || req.headers.origin) {
      res.writeHead(403).end();
      return;
    }
    const controller = new AbortController();
    const start = performance.now();
    res.on("close", () => {
      if (!res.writableEnded) {
        controller.abort();
        if (req.headers["mcp-method"] === "tools/call") {
          log("tool disconnected after", Math.round(performance.now() - start), "ms");
        }
      }
    });
    try {
      const response = await mcp.fetch(
        new Request(url, {
          method: req.method,
          headers: req.headers,
          body: req.method === "POST" ? req : undefined,
          duplex: "half",
          signal: controller.signal,
        }),
      );
      if (res.destroyed) return;
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.flushHeaders();
      if (!response.body) return res.end();
      const stream = Readable.fromWeb(response.body, { signal: controller.signal });
      stream.on("error", () => res.destroy()).pipe(res);
    } catch {
      res.destroy();
    }
  });
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const url = new URL(`http://127.0.0.1:${listener.address().port}/wait`);
  return { listener, url };
}

if (import.meta.main) {
  const { url } = await serveWait(process.argv[2] ?? "progress");
  console.log("Local wait fixture:", url.href);
}
