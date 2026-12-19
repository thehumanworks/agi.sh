import { setTimeout as sleep } from "node:timers/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { signIn } from "./events/access.mjs";

const path = "/mcp/demo";
const forms = {
  approve: {
    title: "Ready to send the preview to testers?",
    body: "This is a test. No invitations will be sent.",
    form: { kind: "approve", allow_comment: true },
  },
  choice: {
    title: "Which build should we preview?",
    body: "Pick one. This won’t publish anything.",
    form: {
      kind: "choice",
      options: [
        { id: "stable", label: "Stable" },
        { id: "beta", label: "Beta" },
      ],
    },
  },
  text: {
    title: "What should I call this preview?",
    body: "Send a short test reply back to your terminal.",
    form: { kind: "text", max_length: 120 },
  },
};

export async function sendAsk({ origin, headers }, kind, log) {
  if (!Object.hasOwn(forms, kind)) throw new Error("Unknown demo");
  const client = new Client(
    { name: "agi.sh iPhone demo", version: "0.0.1" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } }, sdkLogger: {} },
  );
  async function call(name, args) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError || !result.structuredContent) throw new Error("Demo call failed");
    return result.structuredContent;
  }
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(path, origin), {
        requestInit: { headers, redirect: "error" },
      }),
    );
    const ask = { ...forms[kind], channel: "releases", from: "Terminal demo" };
    const { message_id } = await call("post_ask", ask);
    log(`Sent to #releases: ${ask.title}`);
    log("Open agi.sh on your iPhone. Sign in under Account and answer in the connected Inbox.");
    const deadline = Date.now() + 600_000;
    while (Date.now() < deadline) {
      const result = await call("get_response", { message_id });
      if (result.status !== "open") return result;
      await sleep(2000);
    }
    return { status: "still open after ten minutes" };
  } finally {
    await client.close();
  }
}

if (import.meta.main) {
  const kind = process.argv[2] ?? "approve";
  if (!Object.hasOwn(forms, kind) || process.argv.length > 3) {
    console.error("Usage: node agi-air.mjs [approve|choice|text]");
    process.exitCode = 2;
  } else {
    try {
      console.log("Sign in to agi.sh in the browser. This demo won’t deploy anything.");
      const target = await signIn(undefined, path);
      const { status, response } = await sendAsk(target, kind, console.log);
      console.log(
        status === "answered" ? "iPhone reply:" : "Question:",
        JSON.stringify(response ?? status),
      );
      if (status !== "answered") process.exitCode = 1;
    } catch {
      console.error("Couldn’t complete the demo. Check your connection and the Access sign-in.");
      process.exitCode = 1;
    }
  }
}
