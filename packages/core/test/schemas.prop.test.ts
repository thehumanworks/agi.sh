import {
  API,
  ASK_FINAL_STATES,
  ASK_RESOLVED,
  Ask,
  ChannelName,
  LIMITS,
  Problem,
  Title,
  TOOL_NAMES,
  TOOLS,
} from "@agi/protocol";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { test } from "vitest";
import {
  brokenPostAskInputs,
  channelNames,
  forms,
  jsonValues,
  messageIds,
  postAskInputs,
  titles,
  validResponsesFor,
} from "./generators.ts";
import { matchesSubscription, postAskInput } from "./subjects.ts";

test("PBT-17 a channel name is accepted exactly when it fits the rule in 4.9", () =>
  hegel.test((tc) => {
    const name = tc.draw(gs.oneOf(channelNames, gs.text({ maxSize: 60 })), "name");
    const fits =
      name.length >= 1 &&
      name.length <= LIMITS.channelName.maxLength &&
      [...name].every((char) => "abcdefghijklmnopqrstuvwxyz0123456789-".includes(char));
    if (ChannelName.safeParse(name).success !== fits) {
      throw new Error(`"${name}" fits=${fits} but the schema disagrees`);
    }
  }));

test("PBT-17 the title limit in 4.9 is exact", () =>
  hegel.test((tc) => {
    const length = tc.draw(
      gs.integers({ minValue: 0, maxValue: LIMITS.titleMaxLength + 5 }),
      "length",
    );
    const accepted = Title.safeParse("x".repeat(length)).success;
    if (accepted !== (length >= 1 && length <= LIMITS.titleMaxLength)) {
      throw new Error(`a title of length ${length} was ${accepted ? "accepted" : "refused"}`);
    }
  }));

test("PBT-17 every valid post_ask input is accepted unchanged", () =>
  hegel.test((tc) => {
    const input = tc.draw(postAskInputs, "input");
    const parsed = postAskInput.safeParse(input);
    if (!parsed.success) throw new Error(`refused a valid input: ${parsed.error?.message}`);
    if (JSON.stringify(parsed.data) !== JSON.stringify(input)) {
      throw new Error("parsing changed the input");
    }
  }));

test("PBT-17 a post_ask input broken in one way is refused", () =>
  hegel.test((tc) => {
    const valid = tc.draw(postAskInputs, "valid");
    const broken = tc.draw(brokenPostAskInputs(valid), "broken");
    if (postAskInput.safeParse(broken).success) throw new Error("accepted a broken input");
  }));

test("PBT-17 no schema throws, whatever it is given", () =>
  hegel.test((tc) => {
    const anything = tc.draw(jsonValues(), "anything");
    for (const name of TOOL_NAMES) {
      TOOLS[name].input.safeParse(anything);
      TOOLS[name].result.safeParse(anything);
    }
    ASK_RESOLVED.arguments.safeParse(anything);
    ASK_RESOLVED.payload.safeParse(anything);
    API.answer.body.safeParse(anything);
    API.registerDevice.body.safeParse(anything);
    API.patchChannel.body.safeParse(anything);
    Problem.safeParse(anything);
  }));

test("PBT-17 I3 an ask is valid exactly when it has a response and is answered, or neither", () =>
  hegel.test((tc) => {
    const form = tc.draw(forms, "form");
    const status = tc.draw(gs.sampledFrom(["open", ...ASK_FINAL_STATES] as const), "status");
    const withResponse = tc.draw(gs.booleans(), "with response");
    const ask = {
      id: tc.draw(messageIds, "id"),
      kind: "ask",
      channel: tc.draw(channelNames, "channel"),
      title: tc.draw(titles, "title"),
      priority: "normal",
      created_at: "2026-12-18T12:00:00Z",
      form,
      status,
      expires_at: "2026-12-19T12:00:00Z",
      ...(withResponse ? { response: tc.draw(validResponsesFor(form), "response") } : {}),
    };
    const valid = Ask.safeParse(ask).success;
    if (valid !== (withResponse === (status === "answered"))) {
      throw new Error(`status ${status}, response ${withResponse}: schema said ${valid}`);
    }
  }));

test("PBT-6 I6 a subscription receives an event exactly when every argument it gave matches", () =>
  hegel.test((tc) => {
    const payload = {
      message_id: tc.draw(messageIds, "message id"),
      channel: tc.draw(channelNames, "channel"),
      outcome: tc.draw(gs.sampledFrom(ASK_FINAL_STATES), "outcome"),
    };
    const otherChannel = tc.draw(channelNames, "other channel");
    const otherMessage = tc.draw(messageIds, "other message id");
    tc.assume(otherChannel !== payload.channel && otherMessage !== payload.message_id);

    // For each argument: left out, equal to the event's value, or different.
    const channelCase = tc.draw(
      gs.sampledFrom(["absent", "same", "other"] as const),
      "channel arg",
    );
    const messageCase = tc.draw(
      gs.sampledFrom(["absent", "same", "other"] as const),
      "message arg",
    );
    const args = {
      ...(channelCase === "absent"
        ? {}
        : { channel: channelCase === "same" ? payload.channel : otherChannel }),
      ...(messageCase === "absent"
        ? {}
        : { message_id: messageCase === "same" ? payload.message_id : otherMessage }),
    };
    const expected = channelCase !== "other" && messageCase !== "other";
    if (matchesSubscription(args, payload) !== expected) {
      throw new Error(`channel ${channelCase}, message ${messageCase}: expected ${expected}`);
    }
  }));
