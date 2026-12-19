import assert from "node:assert/strict";
import { test } from "node:test";
import { answerLabel, answerSample, sampleInbox } from "../src/demo.ts";

test("sample answers use the protocol without creating real requests", () => {
  const [approve, choice, text] = sampleInbox();
  const result = answerSample(approve, { decision: "approved", comment: "Just 10%" });
  assert.equal(answerLabel(result), "Approved · Just 10%");
  assert.throws(() => answerSample(result, { decision: "denied" }));
  assert.throws(() => answerSample(approve, { text: "not a decision" }));
  assert.equal(answerLabel(answerSample(choice, { selected: ["team"] })), "Our team");
  assert.throws(() => answerSample(choice, { selected: ["team", "testers"] }));
  assert.throws(() => answerSample(choice, { selected: ["unknown"] }));
  assert.equal(answerLabel(answerSample(text, { text: "Faster" })), "Faster");
  assert.throws(() => answerSample(text, { text: "a".repeat(121) }));
  assert.ok(sampleInbox().every((ask) => ask.status === "open"));
});
