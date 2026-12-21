import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";

const workspace = fileURLToPath(new URL("../", import.meta.url));
const container = "pikaanghana-mysql-1";
const maxBytes = 40 * 1024 * 1024;
const format = Buffer.from("PIKA-DB-V1\n");
const backupName = /^pikaanghana-\d{8}T\d{6}Z-[a-f0-9]{8}\.pdb$/;
const restoreName = /^pikaanghana_restore_[a-z0-9_]{4,35}$/;
const fixedEnvironment = "MYSQL_PWD=\"$MYSQL_ROOT_PASSWORD\"";
const databaseClient = "exec env " + fixedEnvironment + " mysql --user=root --batch --skip-column-names --binary-mode";
const directory = resolve(workspace, ".data", "database-backups");

function guard() {
  const database = new URL(process.env.DATABASE_URL || "");
  if (process.env.NODE_ENV === "production" || database.protocol !== "mysql:" ||
    !["127.0.0.1", "localhost"].includes(database.hostname) || database.port !== "3312" || database.pathname !== "/pikaanghana") {
    throw new Error("Use the pikaanghana local Docker test database on port 3312.");
  }
  const assigned = execFileSync("docker", ["inspect", "--format", '{{ index .Config.Labels "com.docker.compose.project" }}|{{ index .Config.Labels "com.docker.compose.service" }}', container], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  if (assigned !== "pikaanghana|mysql") throw new Error("The expected local MySQL Compose service is unavailable.");
  const secret = process.env.INTEGRATION_ENCRYPTION_KEY;
  if (!secret || secret.length < 32) throw new Error("Set the existing local integration encryption key first.");
  return Buffer.from(hkdfSync("sha256", Buffer.from(secret), Buffer.from("pikaanghana-local-backup"), format, 32));
}

function inContainer(program, args, input) {
  const run = spawnSync("docker", ["exec", "-i", container, "sh", "-ec", program, "pikaanghana-backup", ...args], {
    input, maxBuffer: maxBytes, timeout: 120_000, stdio: ["pipe", "pipe", "ignore"],
  });
  if (run.status !== 0 || !run.stdout || run.error) throw new Error("The local MySQL backup command failed. Check that the test database is running and the backup fits its size limit.");
  return run.stdout;
}

function safeDirectory() {
  const dataDirectory = resolve(directory, "..");
  mkdirSync(dataDirectory, { mode: 0o700, recursive: true });
  const parent = lstatSync(dataDirectory);
  if (parent.isSymbolicLink() || !parent.isDirectory()) throw new Error("The local data folder must be a normal directory.");
  try { mkdirSync(directory, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  const stat = lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory() || stat.mode & 0o077)
    throw new Error("The backup directory must be private and must not be a symbolic link.");
  return directory;
}

function encrypt(sql, key) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(format);
  const encrypted = Buffer.concat([cipher.update(gzipSync(sql)), cipher.final()]);
  return Buffer.concat([format, nonce, cipher.getAuthTag(), encrypted]);
}

function decrypt(bytes, key) {
  if (bytes.length <= format.length + 28 || !bytes.subarray(0, format.length).equals(format)) throw new Error("Unknown backup format.");
  const start = format.length;
  try {
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(start, start + 12));
    cipher.setAAD(format);
    cipher.setAuthTag(bytes.subarray(start + 12, start + 28));
    const compressed = Buffer.concat([cipher.update(bytes.subarray(start + 28)), cipher.final()]);
    return gunzipSync(compressed, { maxOutputLength: maxBytes });
  } catch { throw new Error("The backup could not be authenticated with this local key."); }
}

function createBackup(key, now = new Date()) {
  const folder = safeDirectory();
  const data = inContainer("exec env " + fixedEnvironment + " mysqldump --user=root --no-tablespaces --set-gtid-purged=OFF --single-transaction --skip-triggers --skip-add-drop-table --hex-blob -- pikaanghana", []);
  if (!data.length) throw new Error("The local database returned an empty backup.");
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const name = `pikaanghana-${stamp}-${randomBytes(4).toString("hex")}.pdb`;
  const target = join(folder, name), temporary = target + ".pending";
  try {
    writeFileSync(temporary, encrypt(data, key), { mode: 0o600, flag: "wx" });
    renameSync(temporary, target);
  } finally { rmSync(temporary, { force: true }); }
  console.log(`Encrypted local backup saved as ${name}`);
  return name;
}

function restore(key, name, target) {
  if (!backupName.test(name) || basename(name) !== name || !restoreName.test(target))
    throw new Error("Provide a backup filename and a new schema beginning with pikaanghana_restore_.");
  const file = join(safeDirectory(), name);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.mode & 0o077 || stat.size > maxBytes)
    throw new Error("The backup file must be private and within the local size limit.");
  const dump = decrypt(readFileSync(file), key);
  inContainer(databaseClient, [], Buffer.from(`CREATE DATABASE \`${target}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\n`));
  try {
    inContainer(databaseClient + ' --database="$1"', [target], dump);
    const verification = inContainer(databaseClient + ' --database="$1"', [target],
      Buffer.from("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE(); SELECT COUNT(*) FROM `_prisma_migrations` WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;"));
    const [tables, migrations] = verification.toString().trim().split(/\s+/).map(Number);
    if (!tables || !migrations) throw new Error("Restored schema has no tables or migration records.");
    console.log(`Verified isolated restore ${target} with ${tables} tables and ${migrations} migrations.`);
  } catch (error) {
    inContainer(databaseClient, [], Buffer.from(`DROP DATABASE \`${target}\`;\n`));
    throw error;
  }
}

function backups() {
  return readdirSync(safeDirectory()).filter(name => backupName.test(name)).sort();
}

const [operation, name, target] = process.argv.slice(2);
try {
  if (!["create", "list", "restore", "daily"].includes(operation)) throw new Error("Choose create, list, restore <backup filename> <new restore schema>, or daily.");
  const key = guard();
  if (operation === "list") console.log(backups().join("\n"));
  else if (operation === "create") createBackup(key);
  else if (operation === "restore") restore(key, name ?? "", target ?? "");
  else {
    const tick = () => {
      const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
      if (!backups().some(name => name.startsWith(`pikaanghana-${today}`))) createBackup(key);
    };
    tick();
    setInterval(() => {
      try { tick(); } catch (error) { console.error(error.message); }
    }, 60 * 60 * 1000);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
