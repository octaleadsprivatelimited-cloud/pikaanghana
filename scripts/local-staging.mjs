import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { request as requestPlain } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { request as requestSecure } from "node:https";
import { startLocalStoreHosting } from "./local-store-hosting.mjs";
import { verifyEncryptionRotation } from "./staging-encryption-fixture.mjs";

const workspace = fileURLToPath(new URL("../", import.meta.url));
const apiDirectory = join(workspace, "commerce-api");
const mysqlContainer = "pikaanghana-mysql-1";
const maxDumpBytes = 40 * 1024 * 1024;
const rootPassword = 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD"';
const mysql = `exec env ${rootPassword} mysql --user=root --batch --skip-column-names --binary-mode`;
const preservedEnv = Object.fromEntries(["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG"].flatMap(key =>
  process.env[key] === undefined ? [] : [[key, process.env[key]]]));
const unique = randomBytes(7).toString("hex");
const source = { database: `pikaanghana_stage_src_${unique}`, user: `pgstage_src_${unique}`, password: randomBytes(32).toString("hex") };
const target = { database: `pikaanghana_stage_dst_${unique}`, user: `pgstage_dst_${unique}`, password: randomBytes(32).toString("hex") };
const quote = name => `\`${name}\``;
const mysqlUrl = ({ database, user, password }) => `mysql://${user}:${password}@127.0.0.1:3312/${database}`;
const localDbEnv = database => ({ ...preservedEnv, DATABASE_URL: mysqlUrl(database), NODE_ENV: "test" });
const processes = new Set();
const resources = [];
const sockets = new Set();
let directory;
let dbSource;
let dbTarget;
let interrupted = false;
let hosting;

function guard() {
  if (process.argv.length !== 2 || process.env.NODE_ENV === "production")
    throw new Error("Run the staging smoke with no arguments in a local workspace.");
  const result = execFileSync("docker", ["inspect", "--format",
    '{{json (index .NetworkSettings.Ports "3306/tcp")}}|{{ index .Config.Labels "com.docker.compose.project" }}|{{ index .Config.Labels "com.docker.compose.service" }}',
    mysqlContainer], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim();
  const [binding, project, service] = result.split("|");
  const ports = JSON.parse(binding);
  if (project !== "pikaanghana" || service !== "mysql" || !Array.isArray(ports) || ports.length !== 1 ||
      ports[0].HostIp !== "127.0.0.1" || ports[0].HostPort !== "3312")
    throw new Error("The expected Docker MySQL service must use only 127.0.0.1:3312.");
}

function container(program, args = [], input) {
  const command = spawnSync("docker", ["exec", "-i", mysqlContainer, "sh", "-ec", program, "pikaanghana-staging", ...args], {
    input, maxBuffer: maxDumpBytes, timeout: 60_000, stdio: ["pipe", "pipe", "ignore"],
  });
  if (command.status !== 0 || command.error) throw new Error("A local MySQL staging operation failed.");
  return command.stdout;
}
const adminSql = sql => container(mysql, [], Buffer.from(sql));

function createDatabase(item, schemaControl = false) {
  const { database, user, password } = item;
  adminSql(`CREATE DATABASE ${quote(database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`);
  resources.push({ database });
  adminSql(`CREATE USER '${user}'@'%' IDENTIFIED BY '${password}';`);
  resources.push({ user });
  const permissions = schemaControl ? "ALL PRIVILEGES" : "SELECT, INSERT, UPDATE, DELETE";
  adminSql(`GRANT ${permissions} ON ${quote(database)}.* TO '${user}'@'%';`);
}

function migrate() {
  try {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", "prisma/schema.prisma"], {
      cwd: apiDirectory, env: localDbEnv(source), stdio: ["ignore", "pipe", "pipe"], timeout: 60_000,
    });
  } catch {
    throw new Error("Prisma could not apply migrations to the disposable synthetic source.");
  }
}

function restoreSyntheticDump() {
  const sql = container(`exec env ${rootPassword} mysqldump --user=root --no-tablespaces --set-gtid-purged=OFF --single-transaction --skip-triggers --skip-add-drop-table --hex-blob -- "$1"`, [source.database]);
  assert(sql.length > 0, "The synthetic dump must contain schema and fixture rows.");
  // Import as the temporary source account with DDL confined to the target.
  // Application startup uses a different account with no DDL or source grants.
  adminSql(`GRANT ALL PRIVILEGES ON ${quote(target.database)}.* TO '${source.user}'@'%';`);
  try {
    const program = `IFS= read -r MYSQL_PWD; export MYSQL_PWD; exec mysql --user="$1" --database="$2" --binary-mode --batch --skip-column-names`;
    container(program, [source.user, target.database], Buffer.concat([Buffer.from(source.password + "\n"), sql]));
  } finally {
    adminSql(`REVOKE ALL PRIVILEGES ON ${quote(target.database)}.* FROM '${source.user}'@'%';`);
  }
}

async function listen(server) {
  sockets.add(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function close(server) {
  if (!sockets.delete(server)) return;
  await new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
}

function spinChild(command, args, cwd, env) {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  processes.add(child);
  const stop = () => processes.delete(child);
  child.once("exit", stop);
  child.once("error", stop);
  let output = "";
  child.stdout.on("data", data => { output = (output + data).slice(-2200); });
  child.stderr.on("data", data => { output = (output + data).slice(-2200); });
  return { child, output: () => output };
}

async function fixtureWorkspace() {
  // Vite starts in a small source copy with no dotenv files, hosting bindings,
  // output artefacts, or saved data from the working tree.
  const stage = join(directory, "storefront");
  await mkdir(stage, { mode: 0o700 });
  await Promise.all(["src", "public", "vite.config.ts", "tsconfig.json", "package.json"].map(entry =>
    cp(join(workspace, entry), join(stage, entry), { recursive: true })));
  await mkdir(join(stage, "commerce-api"));
  await cp(join(apiDirectory, "src"), join(stage, "commerce-api", "src"), { recursive: true });
  await symlink(join(workspace, "node_modules"), join(stage, "node_modules"), "dir");
  const viteConfig = join(stage, "vite.config.ts");
  const contents = await readFile(viteConfig, "utf8");
  const listener = "server: {\n    port:";
  assert(contents.includes(listener), "The staging runner could not configure isolated Vite filesystem access.");
  const isolated = contents.replace(listener, `server: {\n    fs: { allow: [${JSON.stringify(stage)}, ${JSON.stringify(join(workspace, "node_modules"))}] },\n    port:`);
  await writeFile(viteConfig, isolated
    .replace('  build: { outDir:', '  cacheDir: ".staging-vite-cache",\n  build: { outDir:')
    .replace('    nitro({\n', '    nitro({\n      buildDir: ".staging-nitro-cache",\n'));
  return stage;
}

async function ready(origin, app) {
  let lastStatus;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (interrupted || app.child.exitCode !== null || !processes.has(app.child))
      throw new Error("The isolated storefront exited before readiness.");
    try {
      const response = await fetch(origin + "/api/v1/storefront/config", { signal: AbortSignal.timeout(500) });
      lastStatus = response.status;
      const data = response.ok ? await response.json() : null;
      if (data?.data?.storeName === "pikaanghana staging fixture") return;
    } catch { /* The copied development server may still be starting. */ }
    await delay(150);
  }
  const output = app.output().trim();
  throw new Error(`The staged storefront did not read the fixture configuration. Last status ${lastStatus ?? "unavailable"}.${output ? `\n${output}` : ""}`);
}

async function request(origin, path, method = "GET", data, idempotencyKey) {
  const response = await fetch(origin + path, { method, redirect: "manual", signal: AbortSignal.timeout(12_000), headers: {
    ...(data && { "Content-Type": "application/json", Origin: origin }), ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
  }, ...(data && { body: JSON.stringify(data) }) });
  const content = response.headers.get("content-type") ?? "";
  const body = content.includes("json") ? await response.json() : await response.text();
  return { status: response.status, body };
}

function readLocalTls(securePort, host, path, ca, options = {}) {
  return new Promise((resolve, reject) => {
    const request = requestSecure({ hostname: "127.0.0.1", servername: host, port: securePort, path,
      ca, method: options.method, headers: { Host: host, ...options.headers }, timeout: 8000 }, response => {
      let body = "";
      response.setEncoding("utf8").on("data", data => { body += data; });
      const authorized = response.socket?.authorized;
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body, authorized }));
    });
    request.on("error", reject);
    request.on("timeout", () => request.destroy(new Error("The local TLS request timed out.")));
    request.end();
  });
}

function readLocalHttp(port, host) {
  return new Promise((resolve, reject) => {
    const request = requestPlain({ hostname: "127.0.0.1", port, path: "/", headers: { Host: host }, timeout: 8000 }, response => {
      response.resume();
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers }));
    });
    request.on("error", reject);
    request.on("timeout", () => request.destroy(new Error("The local HTTP request timed out.")));
    request.end();
  });
}

async function verifyLocalBrowser(host, path, title, origin, storefront) {
  const chrome = process.env.CHROMIUM_BIN || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium");
  const profile = join(directory, "market-browser");
  const page = spinChild(chrome, ["--headless=new", "--no-first-run", "--disable-background-networking", "--no-proxy-server",
    `--user-data-dir=${profile}`, `--ignore-certificate-errors-spki-list=${hosting.certificateKeyFingerprint}`,
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "about:blank"], workspace, preservedEnv);
  let socket;
  try {
    let endpoint;
    for (let attempt = 0; attempt < 70 && !endpoint; attempt++) {
      endpoint = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
      if (!endpoint) await delay(100);
    }
    assert(endpoint, "Chromium must start with a temporary profile.");
    const [port] = endpoint.split("\n");
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) })).json();
    socket = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
    await once(socket, "open");
    const commands = new Map(), failures = [];
    let nextId = 0;
    socket.addEventListener("message", event => {
      const reply = JSON.parse(event.data);
      if (reply.method === "Runtime.exceptionThrown") failures.push(reply.params.exceptionDetails.exception?.description || reply.params.exceptionDetails.text);
      if (reply.method === "Network.responseReceived" && reply.params.response.status >= 400) failures.push(`${reply.params.response.status} ${new URL(reply.params.response.url).pathname}`);
      commands.get(reply.id)?.(reply);
    });
    function command(method, params = {}) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { commands.delete(id); reject(new Error(`${method} timed out`)); }, 6000);
        commands.set(id, reply => {
          clearTimeout(timer); commands.delete(id);
          if (reply.error) reject(new Error(reply.error.message));
          else resolve(reply.result);
        });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    await Promise.all([command("Runtime.enable"), command("Network.enable")]);
    await command("Page.navigate", { url: `https://${host}:${hosting.securePort}${path}` });
    async function until(expression, message) {
      for (let attempt = 0; attempt < 140; attempt++) {
        if ((await command("Runtime.evaluate", { expression })).result.value) return;
        await delay(150);
      }
      throw new Error(`${message} ${[...new Set(failures)].slice(0, 18).join(" | ")}`);
    }
    await until(`document.body && document.body.textContent.includes(${JSON.stringify(title)}) && /GBP[^\\d]{0,8}19\\.50.{0,32}display price/.test(document.body.textContent)`,
      "Chromium did not show the country translation and GBP display price.");
    await command("Page.navigate", { url: origin + "/shop" });
    await until(`location.origin === ${JSON.stringify(origin)} && navigator.serviceWorker?.controller?.scriptURL === location.origin + "/local-store-worker.js"`,
      "Chromium did not activate the local web app worker.");
    const { result: { value: iconSizes } } = await command("Runtime.evaluate", { returnByValue: true, awaitPromise: true,
      expression: `fetch(document.querySelector('link[rel="manifest"]').href).then(response => response.json()).then(manifest => manifest.icons.map(icon => icon.sizes))` });
    assert.deepEqual(iconSizes, ["192x192", "512x512"]);
    const stopped = once(storefront.child, "exit");
    storefront.child.kill("SIGTERM");
    await stopped;
    await assert.rejects(fetch(origin + "/shop", { signal: AbortSignal.timeout(4000) }), "The staged storefront should be offline.");
    await command("Page.navigate", { url: origin + path + "?offline=local-fixture" });
    await until(`document.querySelector("h1")?.textContent === "You're offline"`, "The offline storefront fallback did not render.");
    const privateNavigation = await command("Page.navigate", { url: origin + "/account" });
    assert.equal(privateNavigation.errorText, "net::ERR_CONNECTION_REFUSED", "A private account page must not use the public offline fallback.");
    console.log("Chromium verified country-specific language and prices, app icons, and a public offline fallback with account pages excluded.");
  } finally {
    socket?.close();
    if (page.child.exitCode === null) page.child.kill("SIGTERM");
  }
}

async function run() {
  guard();
  directory = await realpath(await mkdtemp(join(tmpdir(), "pikaanghana-staging-")));
  const uploads = join(directory, "uploads");
  await mkdir(uploads, { mode: 0o700 });
  createDatabase(source, true);
  createDatabase(target);
  migrate();
  await import(pathToFileURL(join(apiDirectory, "node_modules", "tsx", "dist", "loader.mjs")).href);
  const { PrismaPersistence } = await import("../commerce-api/src/persistence.ts");
  const { defaultStorefrontConfig, storefrontSettingKey } = await import("../commerce-api/src/storefront-config.ts");
  const { checkoutSchema } = await import("../commerce-api/src/schemas.ts");
  const { findMarketPreview, localMarketPreferenceCookie, marketPaths, marketPreviewHost } = await import("../commerce-api/src/local-market-contract.ts");
  const { createApp } = await import("../commerce-api/src/app.ts");
  const from = new PrismaPersistence(undefined, mysqlUrl(source));
  const to = new PrismaPersistence(undefined, mysqlUrl(target));
  dbSource = from;
  dbTarget = to;
  await from.connect();
  const slug = `synthetic-staging-cotton-${unique}`, name = "Synthetic Staging Cotton Set", variantId = randomUUID(), productId = randomUUID();
  const hidden = { slug: `synthetic-staging-saree-${unique}`, name: "Synthetic Staging Saree", id: randomUUID() };
  const category = { id: randomUUID(), name: "Synthetic staging", slug: "synthetic-staging" };
  await from.db.product.create({ data: { id: productId, status: "ACTIVE", storefrontEnabled: true, slug, name,
    description: "Isolated staging restore fixture", taxRate: 0, category: { create: category },
    variants: { create: { id: variantId, sku: `STAGING-${unique}`, title: "Medium", price: 240, mrp: 240, weightGrams: 150,
      attributes: {}, inventory: { create: { onHand: 6 } } } },
  } });
  await from.db.product.create({ data: { ...hidden, status: "ACTIVE", storefrontEnabled: true, categoryId: category.id,
    description: "Isolated market catalog fixture", taxRate: 0,
    variants: { create: { sku: `MARKET-STAGING-${unique}`, title: "Standard", price: 440, mrp: 440, weightGrams: 150,
      attributes: {}, inventory: { create: { onHand: 3 } } } },
  } });
  await from.saveSetting(storefrontSettingKey("127.0.0.1"), { ...defaultStorefrontConfig, storeName: "pikaanghana staging fixture",
    legalName: "Synthetic store fixture", primaryDomain: "", supportEmail: "staging@example.test", manualDeliveryEnabled: true, deliveryCharge: 45,
    manualBankTransferEnabled: false, codEnabled: true, requireCodConfirmation: false, analyticsPromptEnabled: false });
  const market = { country: "GB", name: "Synthetic United Kingdom", currency: "GBP", language: "hi" };
  await from.saveSetting("local-storefront-markets-v1", { revision: 1, markets: [{ ...market, enabled: true, hiddenProductIds: [hidden.id] }] });
  const translation = { title: "परीक्षण सूती सेट", description: "Synthetic market translation." };
  await from.saveSetting(`local-translation:PRODUCT:hi:${productId}`, { revision: 1, published: translation, draft: null, versions: [] });
  await from.saveSetting("local-storefront-price-book-v1", { revision: 1, defaultCurrency: "INR", quotes: [{ variantId, currency: "GBP", amountMinor: 1950 }] });
  restoreSyntheticDump();
  await to.connect();
  assert.equal(await to.db.product.count(), 2);
  assert.equal(await to.db.user.count(), 0);
  assert.equal(await to.db.integrationConfig.count(), 0);
  assert.equal(await to.db.order.count(), 0);
  const [migrations] = await to.db.$queryRawUnsafe("SELECT COUNT(*) AS count FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL");
  assert(migrations.count > 0n, "The restore must include applied migration records.");
  await assert.rejects(to.db.$queryRawUnsafe(`SELECT COUNT(*) FROM ${quote(source.database)}.Product`), "The staging service account must be unable to read source rows.");
  await assert.rejects(to.db.$executeRawUnsafe("CREATE TABLE ForbiddenStagingDDL (id INT PRIMARY KEY)"), "The staging service account must be unable to change the schema.");
  const reserved = createServer();
  const frontPort = await listen(reserved);
  const origin = `http://127.0.0.1:${frontPort}`;
  const apiConfig = {
    NODE_ENV: "test", DATABASE_URL: mysqlUrl(target), USE_DATABASE: true, PORT: 0, CORS_ORIGINS: origin, TRUST_PROXY: "",
    UPLOAD_DIR: uploads, PUBLIC_UPLOAD_BASE_URL: origin + "/uploads", MEDIA_STORAGE_PROVIDER: "local",
    GOOGLE_AUTH_ENABLED: "false", MOBILE_OTP_ENABLED: "false", LOCAL_STAFF_ACCESS: "false",
    JWT_SECRET: randomBytes(32).toString("hex"), JWT_REFRESH_SECRET: randomBytes(32).toString("hex"), INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  };
  let externalCalls = 0;
  const { app } = await createApp({ config: apiConfig, persistence: to, providerRequest: async () => {
    externalCalls++;
    throw new Error("The staging smoke cannot reach an external service.");
  }, logDestination: { write() {} } });
  const api = app.listen(0, "127.0.0.1");
  sockets.add(api);
  await once(api, "listening");
  const apiPort = api.address().port;
  const base = `http://127.0.0.1:${apiPort}`;
  assert.equal((await fetch(base + "/ready", { signal: AbortSignal.timeout(5000) })).status, 200);
  assert.equal((await request(base, "/api/v1/auth/providers")).body.data.google.enabled, false);
  const stage = await fixtureWorkspace();
  await close(reserved);
  const storefront = spinChild(process.execPath, [join(workspace, "node_modules", "vite", "bin", "vite.js"), "dev",
    "--host", "127.0.0.1", "--port", String(frontPort), "--strictPort"], stage, {
    ...preservedEnv, NODE_ENV: "development", CI: "true", APP_URL: origin, FRONTEND_PORT: String(frontPort),
    COMMERCE_API_PORT: String(apiPort), VITE_COMMERCE_API_URL: "", VITE_STOREFRONT_PREVIEW: "false", VITE_PUBLIC_SITE_URL: origin,
  });
  await ready(origin, storefront);
  const [home, shop, product, providerFlags] = await Promise.all([
    request(origin, "/"), request(origin, "/shop"), request(origin, `/product/${slug}`), request(origin, "/api/v1/payments/providers"),
  ]);
  for (const [route, page] of [["/", home], ["/shop", shop], [`/product/${slug}`, product]])
    assert.equal(page.status, 200, `Failed to render ${route}: ${typeof page.body === "string" ? page.body.slice(0, 180) : JSON.stringify(page.body)}\n${storefront.output()}`);
  assert.match(product.body, new RegExp(name));
  const ukHost = marketPreviewHost("GB");
  hosting = await startLocalStoreHosting({ source: origin, markets: [ukHost] });
  assert(Date.parse(hosting.certificateValidUntil) > Date.now(), "The local TLS certificate must be unexpired.");
  const encrypted = await readLocalTls(hosting.securePort, hosting.primary, `/product/${slug}`, hosting.ca);
  assert.equal(encrypted.status, 200);
  assert.equal(encrypted.authorized, true);
  assert.match(encrypted.body, new RegExp(name));
  const alias = await readLocalTls(hosting.securePort, hosting.aliases[0], `/product/${slug}?ref=fixture`, hosting.ca);
  assert.equal(alias.status, 308, "The HTTPS alias redirects to the primary storefront.");
  assert.equal(alias.headers.location, `https://${hosting.primary}:${hosting.securePort}/product/${slug}?ref=fixture`);
  const [countryStore, countryMarket, countryCheckout, countryPrivate, countryPost, countryTranslation, countryPrices] = await Promise.all([
    readLocalTls(hosting.securePort, ukHost, `/product/${slug}`, hosting.ca),
    readLocalTls(hosting.securePort, ukHost, marketPaths.storefront, hosting.ca),
    readLocalTls(hosting.securePort, ukHost, "/checkout", hosting.ca),
    readLocalTls(hosting.securePort, ukHost, "/api/v1/account/orders", hosting.ca),
    readLocalTls(hosting.securePort, ukHost, "/api/v1/checkout", hosting.ca, { method: "POST" }),
    readLocalTls(hosting.securePort, ukHost, `/api/v1/storefront/translations/PRODUCT/${productId}/hi`, hosting.ca),
    readLocalTls(hosting.securePort, ukHost, "/api/v1/storefront/local-price-book", hosting.ca),
  ]);
  assert.equal(countryStore.status, 200);
  assert.equal(countryStore.headers["x-robots-tag"], "noindex, nofollow");
  assert.match(countryStore.body, new RegExp(name));
  const entry = /<script[^>]*src="([^"]+)"[^>]*data-pika-client="true"/.exec(countryStore.body)?.[1];
  assert(entry, "The country storefront includes its browser entry.");
  const browserEntry = await readLocalTls(hosting.securePort, ukHost, entry, hosting.ca);
  assert.equal(browserEntry.status, 200, `Failed to load browser entry ${entry.slice(0, 200)}`);
  assert.equal(countryMarket.status, 200);
  assert.deepEqual(findMarketPreview(ukHost, JSON.parse(countryMarket.body).data), market);
  assert.equal(countryCheckout.status, 303);
  assert.equal(countryCheckout.headers.location, `https://${hosting.primary}:${hosting.securePort}/checkout`);
  assert.equal(countryPrivate.status, 404);
  assert.equal(countryPost.status, 404);
  assert.deepEqual(JSON.parse(countryTranslation.body).data, translation);
  assert.deepEqual(JSON.parse(countryPrices.body).data.quotes, [{ variantId, currency: "GBP", amountMinor: 1950 }]);
  const restrictedPath = `/product/${hidden.slug}`;
  const [restrictedPage, restrictedApi, restrictedShop, normalPage, selectedPage, previewPriority] = await Promise.all([
    readLocalTls(hosting.securePort, ukHost, restrictedPath, hosting.ca),
    readLocalTls(hosting.securePort, ukHost, `/api/v1/products/${hidden.slug}`, hosting.ca),
    readLocalTls(hosting.securePort, ukHost, "/shop", hosting.ca),
    request(origin, restrictedPath),
    fetch(origin + restrictedPath, { headers: { cookie: `${localMarketPreferenceCookie}=GB` }, signal: AbortSignal.timeout(10000) }),
    readLocalTls(hosting.securePort, ukHost, `/api/v1/products/${hidden.slug}?market=IN`, hosting.ca),
  ]);
  assert.equal(normalPage.status, 200);
  assert.equal(restrictedPage.status, 404);
  assert.equal(restrictedApi.status, 404);
  assert.equal(selectedPage.status, 404);
  assert.equal(previewPriority.status, 404);
  assert.equal(restrictedShop.status, 200);
  assert(!restrictedShop.body.includes(hidden.name), "The restricted product must not render on the country shop page.");
  await assert.rejects(readLocalTls(hosting.securePort, "unconfigured.pikaanghana.localhost", "/", hosting.ca), { code: "ERR_TLS_CERT_ALTNAME_INVALID" });
  await assert.rejects(readLocalTls(hosting.securePort, hosting.primary, "/"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
  const secureOnly = await readLocalHttp(hosting.insecurePort, hosting.primary);
  assert.equal(secureOnly.status, 308, "HTTP traffic redirects to the primary HTTPS storefront.");
  assert.equal(secureOnly.headers.location, `https://${hosting.primary}:${hosting.securePort}/`);
  const unknown = await readLocalHttp(hosting.insecurePort, "unconfigured.pikaanghana.localhost");
  assert.equal(unknown.status, 421);
  assert.equal(providerFlags.body.data.cashfree.enabled, false);
  assert.equal(providerFlags.body.data.manualBank.enabled, false);
  assert.equal(providerFlags.body.data.cod.enabled, true);
  assert.equal((await request(origin, "/api/v1/admin/orders")).status, 401);
  const cart = { lines: [{ variantId, quantity: 2 }], postalCode: "500081", paymentProvider: "cod" };
  const quotation = await request(origin, "/api/v1/checkout/quote", "POST", cart);
  assert.equal(quotation.status, 200, JSON.stringify(quotation.body));
  const total = 525;
  assert.equal(quotation.body.data.total, total);
  const terms = checkoutSchema.shape.acceptedTerms.unwrap().value;
  const orderInput = { ...cart, shippingAddress: { line1: "Synthetic lane 51", city: "Hyderabad", state: "Telangana", country: "IN" },
    contact: { name: "Synthetic staging shopper", email: "stage-shopper@example.test", phone: "9876543210" }, expectedTotal: total, acceptedTerms: terms };
  const key = randomUUID();
  const placed = await request(origin, "/api/v1/checkout", "POST", orderInput, key);
  const replay = await request(origin, "/api/v1/checkout", "POST", orderInput, key);
  assert.equal(placed.status, 201, JSON.stringify(placed.body));
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(placed.body.data.order.id, replay.body.data.order.id);
  assert.equal(placed.body.data.order.status, "CONFIRMED");
  assert.equal(await to.db.order.count(), 1);
  assert.equal(await to.db.payment.count(), 0);
  assert.equal(await from.db.order.count(), 0);
  const [originalStock, stagedStock] = await Promise.all([from, to].map(database =>
    database.db.inventory.findUniqueOrThrow({ where: { variantId }, select: { onHand: true, reserved: true } })));
  assert.deepEqual(originalStock, { onHand: 6, reserved: 0 });
  assert.equal(stagedStock.onHand - stagedStock.reserved, 4);
  if (process.env.LOCAL_STAGING_BROWSER === "1") await verifyLocalBrowser(ukHost, `/product/${slug}`, translation.title, origin, storefront);
  await verifyEncryptionRotation(to.db);
  assert.equal(externalCalls, 0);
  console.log(`Staging smoke passed with ${migrations.count} restored migrations, verified TLS, domain redirects, country previews, COD checkout, idempotent retry, isolated inventory, and encryption-key rollover.`);
}

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  interrupted = true;
  for (const child of processes) child.kill("SIGTERM");
});

try {
  await run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await hosting?.close();
  for (const child of processes) {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit").catch(() => undefined), delay(1800)]);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  await Promise.allSettled([...sockets].map(close));
  await Promise.allSettled([dbSource?.disconnect(), dbTarget?.disconnect()]);
  let cleanupError = false;
  for (const item of resources.reverse()) {
    try {
      if (item.user) adminSql(`DROP USER '${item.user}'@'%';`);
      else adminSql(`DROP DATABASE ${quote(item.database)};`);
    } catch { cleanupError = true; }
  }
  if (directory) {
    // fs.rm on the temp tree unlinks its node_modules symlink and does not
    // enter the shared dependency tree.
    await rm(directory, { recursive: true, force: true, maxRetries: 2 }).catch(() => { cleanupError = true; });
  }
  if (cleanupError) {
    console.error(`Staging cleanup did not finish. Review disposable schemas ${source.database} and ${target.database} in the local Compose database.`);
    process.exitCode = 1;
  }
  if (interrupted) process.exitCode = 1;
}
