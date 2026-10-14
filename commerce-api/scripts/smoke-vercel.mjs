import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "pikaanghana-vercel-"));
try {
  await mkdir(join(directory, "src"));
  await mkdir(join(directory, "dist"));
  await writeFile(join(directory, "package.json"), JSON.stringify({ type: "commonjs" }));
  await cp(join(root, "src/index.cjs"), join(directory, "src/index.cjs"));
  await cp(join(root, "dist/vercel.cjs"), join(directory, "dist/vercel.cjs"));
  await symlink(join(root, "node_modules"), join(directory, "node_modules"), "dir");
  const script = `
    const assert = require('node:assert/strict');
    const app = require('./src/index.cjs');
    assert.equal(typeof app, 'function');
    const server = app.listen(0, '127.0.0.1', async () => {
      try {
        const base = 'http://127.0.0.1:' + server.address().port;
        const products = await fetch(base + '/api/v1/products');
        assert.equal(products.status, 200);
        assert.equal((await products.json()).data.length, 8);
        const config = await fetch(base + '/api/v1/storefront/config');
        assert.equal((await config.json()).data.storeName, 'pikaanghana');
        assert.equal((await fetch(base + '/api/v1/admin/products')).status, 401);
        const webhook = await fetch(base + '/webhooks/cashfree', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        assert.equal(webhook.status, 401);
      } catch (error) { console.error(error); process.exitCode = 1; }
      finally { server.close(); }
    });
  `;
  const result = spawnSync(process.execPath, ["--input-type=commonjs", "-e", script], {
    cwd: directory,
    env: {
      ...process.env, NODE_ENV: "test", USE_DATABASE: "false",
      DATABASE_URL: "mysql://fixture:unused@127.0.0.1/pikaanghana_fixture",
      JWT_SECRET: "test-access-secret-at-least-32-characters",
      JWT_REFRESH_SECRET: "test-refresh-secret-at-least-32-characters",
      INTEGRATION_ENCRYPTION_KEY: "test-encryption-secret-at-least-32-characters",
      CORS_ORIGINS: "https://pikaanghana.vercel.app",
      DATABASE_HOST: undefined, DATABASE_USER: undefined, DATABASE_PASSWORD: undefined, DATABASE_NAME: undefined,
    },
    encoding: "utf8", timeout: 30_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || "Packaged Vercel API failed to load.");
  console.log("Vercel API smoke passed: CommonJS runtime loading, catalog/config responses, admin denial and signed-webhook enforcement.");
} finally {
  await rm(directory, { recursive: true, force: true });
}
