import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  EVENTS_ACTIVE_NOTIFICATION,
  EVENTS_EVENT_NOTIFICATION,
  EVENTS_HEARTBEAT_NOTIFICATION,
} from "@modelcontextprotocol/client/ext/events";
import { connect, name } from "./client.mjs";

function cpu(pid) {
  const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(" ");
  return Number(fields[13]) + Number(fields[14]);
}

export async function idle(target) {
  const ticks =
    target.pid && process.platform === "linux" && Number(execFileSync("getconf", ["CLK_TCK"]));
  let streams = 0;
  let eventsReceived = 0;
  let heartbeats = 0;
  let last;
  let longestGap = 0;
  const { client, events } = await connect(target, ({ method }) => {
    if (method === EVENTS_ACTIVE_NOTIFICATION) streams++;
    if (method === EVENTS_EVENT_NOTIFICATION) eventsReceived++;
    if (method === EVENTS_HEARTBEAT_NOTIFICATION) {
      const now = performance.now();
      longestGap = Math.max(longestGap, now - last);
      last = now;
      heartbeats++;
    }
  });
  try {
    const stream = await events.subscribe({ name, delivery: "push" });
    const start = performance.now();
    last = start;
    const before = ticks && cpu(target.pid);
    console.log("Idle stream started", new Date().toISOString());
    await sleep(3_600_000);
    const end = performance.now();
    console.log({
      seconds: (end - start) / 1000,
      localWorkerdCpuSeconds: ticks ? (cpu(target.pid) - before) / ticks : undefined,
      streams,
      heartbeats,
      eventsReceived,
      longestGapMs: Math.max(longestGap, end - last),
    });
    await stream.cancel();
    assert.equal(streams, 1);
    assert.equal(eventsReceived, 0);
    assert.ok(heartbeats > 0 && Math.max(longestGap, end - last) < 30_000);
  } finally {
    await client.close();
  }
}
