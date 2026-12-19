import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export async function localWorker() {
  const dir = await mkdtemp(join(tmpdir(), "agi-events-"));
  let runtime;
  const close = async () => {
    if (runtime?.kill("SIGKILL")) await once(runtime, "exit");
    await rm(dir, { recursive: true, force: true });
  };
  try {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: "fixture" }] };
    await mkdir(join(dir, "storage"));
    await writeFile(join(dir, "keys.json"), JSON.stringify(jwks));
    await copyFile(new URL("local.capnp", import.meta.url), join(dir, "local.capnp"));
    await copyFile(new URL("../dist/worker.mjs", import.meta.url), join(dir, "worker.mjs"));
    const sign = (subject) =>
      new SignJWT({ email: "owner@example.invalid" })
        .setSubject(subject)
        .setIssuer("https://nothumanlabs.cloudflareaccess.com")
        .setAudience("local")
        .setExpirationTime("2h")
        .setProtectedHeader({ alg: "RS256", kid: "fixture" })
        .sign(privateKey);
    const headers = { "Cf-Access-Jwt-Assertion": await sign("owner") };
    runtime = spawn("workerd", ["serve", "local.capnp", "--control-fd=3"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "inherit", "pipe"],
    });
    const [data] = await Promise.race([
      once(runtime.stdio[3], "data", { signal: AbortSignal.timeout(10_000) }),
      once(runtime, "exit").then(() => {
        throw new Error("workerd failed to start");
      }),
    ]);
    const { port } = JSON.parse(data);
    return { origin: `http://127.0.0.1:${port}`, headers, sign, close, pid: runtime.pid };
  } catch (error) {
    await close();
    throw error;
  }
}
