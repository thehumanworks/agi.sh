import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { on, once } from "node:events";
import { signIn } from "./access.mjs";
import { connect, fire, name } from "./client.mjs";
import { idle } from "./idle.mjs";
import { localWorker } from "./local.mjs";

function expectTick(event, id) {
  assert.equal(event.name, name);
  assert.equal(event.eventId, id);
  assert.deepEqual(event.data, { id });
}

async function poll(target) {
  const { client, events } = await connect(target);
  try {
    assert.deepEqual(
      (await client.listTools()).tools.map((tool) => tool.name),
      ["ping"],
    );
    assert.equal((await client.callTool({ name: "ping" })).content[0].text, "pong");
    const list = await events.list();
    assert.deepEqual(
      list.events.map((event) => event.name),
      [name],
    );
    assert.deepEqual(list.events[0].delivery.toSorted(), ["poll", "push"]);
    console.log("PASS demo.tick listed and ping returned pong on 2026-07-28");
    const subscription = await events.subscribe({ name, delivery: "poll" });
    try {
      const id = await fire(target);
      const next = await subscription[Symbol.asyncIterator]().next();
      expectTick(next.value, id);
      console.log("PASS poll received the fired tick");
    } finally {
      await subscription.cancel();
    }
  } finally {
    await client.close();
  }
}

async function withStream({ origin, headers }, cursor, check) {
  const child = fork(new URL("stream.mjs", import.meta.url), { env: {} });
  const exited = once(child, "exit");
  const messages = on(child, "message", { close: ["exit"], signal: AbortSignal.timeout(75_000) });
  async function receive(kind) {
    const message = (await messages.next()).value?.[0];
    assert.equal(message?.kind, kind);
    return message;
  }
  try {
    child.send({ origin, headers, cursor });
    await receive("ready");
    return await check(receive);
  } finally {
    child.kill("SIGKILL");
    const [, signal] = await exited;
    assert.equal(signal, "SIGKILL");
  }
}

async function checkEvents(target) {
  if (target.sign) {
    const url = new URL("/api/demo/fire", target.origin);
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    assert.equal((await fetch(url, { headers: target.headers })).status, 404);
    const other = { "Cf-Access-Jwt-Assertion": await target.sign("other-subject") };
    assert.equal(await fire({ origin: target.origin, headers: other }), "1");
    assert.equal(await fire(target), "1");
    console.log("PASS only signed POST can fire and subjects have separate logs");
  }
  await poll(target);
  const cursor = await withStream(target, null, async (receive) => {
    const elapsed = [];
    let saved;
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      const id = await fire(target);
      const tick = await receive("tick");
      elapsed.push(performance.now() - start);
      expectTick(tick.value, id);
      saved = tick.cursor;
    }
    const p95 = elapsed.sort((a, b) => a - b)[18];
    assert.ok(p95 < 2000);
    console.log(`PASS 20 push samples, p95 ${p95.toFixed(1)} ms`);
    assert.equal((await receive("heartbeat")).received, 20);
    console.log("PASS heartbeat while idle");
    assert.ok(saved);
    return saved;
  });
  const missed = [await fire(target), await fire(target), await fire(target)];
  await withStream(target, cursor, async (receive) => {
    missed.push(await fire(target));
    for (const id of missed) expectTick((await receive("tick")).value, id);
    assert.equal((await receive("heartbeat")).received, missed.length);
  });
  console.log(
    "PASS killed client resumed: three missed ticks, then one live tick, once each in order",
  );
}

const local = process.argv.includes("--local");
const measureIdle = process.argv.includes("--idle");
async function run() {
  for (const arg of process.argv.slice(2)) assert.ok(["--local", "--idle"].includes(arg));
  console.log(local ? "Local workerd, signed test identity" : "Live Cloudflare Access");
  const target = local ? await localWorker() : await signIn();
  const timer = setTimeout(
    async () => {
      console.error("Timed out waiting for the events proof");
      await target.close?.();
      process.exit(1);
    },
    measureIdle ? 3_690_000 : 120_000,
  );
  try {
    if (measureIdle) await idle(target);
    else await checkEvents(target);
  } finally {
    clearTimeout(timer);
    await target.close?.();
  }
}

run().catch((error) => {
  console.error(local ? error : `Events proof failed: ${error.name}`);
  process.exitCode = 1;
});
