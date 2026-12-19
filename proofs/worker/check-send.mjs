import assert from "node:assert/strict";
import { localWorker } from "./events/local.mjs";
import { sendAsk } from "./send-ask.mjs";

const target = await localWorker();
try {
  const endpoint = new URL("/api/demo/asks", target.origin);
  await assert.rejects(
    sendAsk(target, "invalid", () => {}),
    /Unknown demo/,
  );
  for (const [kind, response] of [
    ["approve", { decision: "approved", comment: "Ready" }],
    ["choice", { selected: ["beta"] }],
    ["text", { text: "Air preview" }],
  ]) {
    const posted = Promise.withResolvers();
    const completion = sendAsk(target, kind, posted.resolve);
    await Promise.race([posted.promise, completion]);
    const inbox = await fetch(endpoint, { headers: target.headers });
    const [message] = (await inbox.json()).messages;
    assert.equal(message.status, "open");
    assert.equal(message.form.kind, kind);
    const result = await fetch(`${endpoint}/${message.id}/response`, {
      method: "POST",
      headers: {
        ...target.headers,
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify(response),
    });
    assert.equal(result.status, 200);
    assert.deepEqual(await completion, { status: "answered", response });
    console.log("PASS terminal to inbox to terminal:", kind);
  }
} finally {
  await target.close();
}
