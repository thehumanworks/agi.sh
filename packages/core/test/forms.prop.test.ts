import { Form } from "@agi/protocol";
import * as hegel from "@hegeldev/hegel";
import { test } from "vitest";
import { brokenResponsesFor, forms, jsonValues, validResponsesFor } from "./generators.ts";
import { validateResponse } from "./subjects.ts";

test("PBT-2 I3 every generated form is a valid form", () =>
  hegel.test((tc) => {
    const form = tc.draw(forms, "form");
    const parsed = Form.safeParse(form);
    if (!parsed.success) throw new Error(`the Form schema refused it: ${parsed.error.message}`);
  }));

test("PBT-2 I3 validateResponse accepts every response built from the form", () =>
  hegel.test((tc) => {
    const form = tc.draw(forms, "form");
    const response = tc.draw(validResponsesFor(form), "response");
    const result = validateResponse(form, response);
    if (!result.ok) throw new Error(`refused a valid response: ${result.issues.join("; ")}`);
    if (JSON.stringify(result.value) !== JSON.stringify(response)) {
      throw new Error("validation changed the response");
    }
  }));

test("PBT-2 I3 validateResponse rejects a response broken in one way", () =>
  hegel.test((tc) => {
    const form = tc.draw(forms, "form");
    const valid = tc.draw(validResponsesFor(form), "valid");
    const broken = tc.draw(brokenResponsesFor(form, valid), "broken");
    const result = validateResponse(form, broken);
    if (result.ok) throw new Error("accepted a broken response");
    if (result.issues.length === 0) throw new Error("refused without saying why");
  }));

test("PBT-2 I3 validateResponse never throws, whatever it is given", () =>
  hegel.test((tc) => {
    const form = tc.draw(forms, "form");
    const anything = tc.draw(jsonValues(), "anything");
    const result = validateResponse(form, anything);
    if (result.ok) {
      // Whatever was accepted must also be what a second pass accepts.
      if (!validateResponse(form, result.value).ok) {
        throw new Error("an accepted value was refused the second time");
      }
    }
  }));
