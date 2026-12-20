import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

const scanner = fileURLToPath(new URL("../../scripts/check-public-secrets.mjs", import.meta.url));

it.each(["S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_SESSION_TOKEN"])("rejects a public asset containing %s without printing the credential", async name => {
  const directory = await mkdtemp(join(tmpdir(), "pikaanghana-media-secret-"));
  const secret = `fixture-only-${name.toLowerCase()}-not-a-real-credential`;
  try {
    await writeFile(join(directory, "client.js"), JSON.stringify({ accidentallyBundled: secret }));
    const result = spawnSync(process.execPath, [scanner, directory], { env: { ...process.env, [name]: secret }, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Server secret ${name}`);
    expect(`${result.stdout}${result.stderr}`).not.toContain(secret);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it("accepts public assets that contain storage labels without credential values", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pikaanghana-media-public-"));
  try {
    await writeFile(join(directory, "client.js"), 'const provider = "s3"; const label = "S3_SECRET_KEY";');
    const result = spawnSync(process.execPath, [scanner, directory], { env: { ...process.env, S3_SECRET_KEY: "fixture-only-private-storage-key" }, encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("1 files checked");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
