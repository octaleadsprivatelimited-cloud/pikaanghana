import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const envPath = fileURLToPath(new URL("../.env", import.meta.url));

if (!existsSync(envPath)) {
  const values = {
    MYSQL_PASSWORD: randomBytes(24).toString("hex"),
    MYSQL_ROOT_PASSWORD: randomBytes(24).toString("hex"),
    JWT_SECRET: randomBytes(48).toString("hex"),
    JWT_REFRESH_SECRET: randomBytes(48).toString("hex"),
    INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  };
  let contents = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  for (const [key, value] of Object.entries(values)) {
    contents = contents.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${value}`);
  }
  contents = contents.replace(/^DATABASE_URL=.*$/m,
    `DATABASE_URL=mysql://pikaanghana:${values.MYSQL_PASSWORD}@localhost:3312/pikaanghana`);
  writeFileSync(envPath, contents, { flag: "wx", mode: 0o600 });
  console.log("Created private pikaanghana development settings with unique secrets.");
}

const settings = parseEnv(readFileSync(envPath, "utf8"));
let database;
try {
  database = new URL(settings.DATABASE_URL);
} catch {
  throw new Error("Set a valid local pikaanghana DATABASE_URL in .env.");
}
if (settings.NODE_ENV !== "development" || settings.USE_DATABASE !== "true" ||
    database.protocol !== "mysql:" || !["localhost", "127.0.0.1"].includes(database.hostname) ||
    database.port !== "3312" || database.pathname !== "/pikaanghana" ||
    decodeURIComponent(database.username) !== "pikaanghana" ||
    settings.MYSQL_USER !== "pikaanghana" || settings.MYSQL_DATABASE !== "pikaanghana" ||
    decodeURIComponent(database.password) !== settings.MYSQL_PASSWORD ||
    ["DATABASE_HOST", "DATABASE_USER", "DATABASE_PASSWORD", "DATABASE_NAME"].some(key => settings[key])) {
  throw new Error("Local setup requires the dedicated pikaanghana development database on port 3312. Use db:deploy separately for hosted databases.");
}
for (const key of ["MYSQL_PASSWORD", "MYSQL_ROOT_PASSWORD", "JWT_SECRET", "JWT_REFRESH_SECRET", "INTEGRATION_ENCRYPTION_KEY"]) {
  if (!settings[key] || /change[_-]|replace[_-]|base64-encoded/i.test(settings[key])) {
    throw new Error(`Replace the placeholder ${key} in .env before running local setup.`);
  }
}

const env = { ...process.env, ...settings };
for (const key of ["DATABASE_HOST", "DATABASE_USER", "DATABASE_PASSWORD", "DATABASE_NAME", "DATABASE_PORT", "RUN_DB_TESTS"]) delete env[key];
const run = (command, args) => {
  const result = spawnSync(command, args, { cwd: root, env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
};

run("pnpm", ["--dir", "commerce-api", "install", "--frozen-lockfile"]);
run("pnpm", ["build:api"]);
const { loadConfig } = await import("../commerce-api/dist/src/config.js");
loadConfig(env);
run("docker", ["compose", "up", "-d", "--wait", "mysql", "redis"]);
run("pnpm", ["--dir", "commerce-api", "db:deploy"]);
run("pnpm", ["--dir", "commerce-api", "seed"]);
run("pnpm", ["--dir", "commerce-api", "db:smoke"]);
console.log("pikaanghana backend configured. Run pnpm dev:api and pnpm dev to open http://localhost:5190.");
