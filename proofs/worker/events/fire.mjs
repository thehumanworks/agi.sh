import { signIn } from "./access.mjs";
import { fire } from "./client.mjs";

try {
  const target = await signIn();
  const start = new Date().toISOString();
  const id = await fire(target);
  console.log(start, "POST /api/demo/fire 201 demo.tick", id);
} catch {
  console.error("Could not sign in and fire demo.tick");
  process.exitCode = 1;
}
