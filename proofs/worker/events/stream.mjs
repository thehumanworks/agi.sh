import { once } from "node:events";
import {
  EVENTS_ACTIVE_NOTIFICATION,
  EVENTS_EVENT_NOTIFICATION,
  EVENTS_HEARTBEAT_NOTIFICATION,
} from "@modelcontextprotocol/client/ext/events";
import { connect, name } from "./client.mjs";

async function stream() {
  const [target] = await once(process, "message");
  let starts = 0;
  let received = 0;
  const { events } = await connect(target, ({ method }) => {
    if (method === EVENTS_ACTIVE_NOTIFICATION && ++starts > 1) process.send({ kind: "reconnect" });
    if (method === EVENTS_EVENT_NOTIFICATION) received++;
    if (method === EVENTS_HEARTBEAT_NOTIFICATION) process.send({ kind: "heartbeat", received });
  });
  const subscription = await events.subscribe({
    name,
    delivery: "push",
    cursor: target.cursor,
    onGap: () => process.send({ kind: "gap" }),
  });
  process.send({ kind: "ready" });
  const reader = subscription[Symbol.asyncIterator]();
  let next = reader.next();
  for (;;) {
    const { done, value } = await next;
    if (done) throw new Error("Stream ended");
    next = reader.next();
    process.send({ kind: "tick", value, cursor: subscription.cursor });
  }
}

process.on("disconnect", () => process.exit(0));
stream().catch(() => {
  process.exitCode = 1;
  process.send({ kind: "error" });
  process.disconnect();
});
