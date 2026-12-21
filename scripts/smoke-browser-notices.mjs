import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import ts from "typescript";

const chromePath = process.env.CHROMIUM_BIN || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium");
await access(chromePath);
const implementation = await readFile(new URL("../src/lib/browser-notices.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(implementation, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } });
const page = '<!doctype html><title>Local desktop notification verification</title><main>Browser notification fixture</main>';
const server = createServer((request, response) => {
  if (request.url === "/desktop-notices.js") response.writeHead(200, { "Content-Type": "text/javascript" }).end(outputText);
  else response.writeHead(200, { "Content-Type": "text/html" }).end(page);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), "pika-desktop-notice-fixture-"));
const chrome = spawn(chromePath, ["--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
  "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const exit = new Promise(resolve => { chrome.once("exit", resolve); chrome.once("error", resolve); });
let socket;
try {
  let endpoint = "";
  for (let attempt = 0; attempt < 70; attempt++) {
    endpoint = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    if (endpoint) break;
    await delay(100);
  }
  assert(endpoint, "Chromium launched its isolated debug fixture.");
  const [port, address] = endpoint.split("\n");
  socket = new WebSocket(`ws://127.0.0.1:${port}${address}`);
  await once(socket, "open");
  let sequence = 0;
  const requests = new Map();
  socket.onmessage = event => {
    const packet = JSON.parse(event.data);
    const handler = requests.get(packet.id);
    if (!handler) return;
    requests.delete(packet.id);
    clearTimeout(handler.timer);
    if (packet.error) handler.reject(new Error(packet.error.message));
    else handler.resolve(packet.result);
  };
  function command(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => { requests.delete(id); reject(new Error(`${method} timed out`)); }, 8_000);
      requests.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
    });
  }
  const evaluate = async (sessionId, expression) => {
    const response = await command("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true }, sessionId);
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  };
  async function tab() {
    const { targetId } = await command("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await command("Target.attachToTarget", { targetId, flatten: true });
    await command("Page.navigate", { url: origin }, sessionId);
    for (let attempts = 0; attempts < 60; attempts++) {
      if (await evaluate(sessionId, "location.origin").catch(() => false) === origin) return sessionId;
      await delay(100);
    }
    throw new Error("Fixture document did not load.");
  }
  const [left, right] = await Promise.all([tab(), tab()]);
  const account = "browser-fixture-account";
  const code = (body, side = left) => evaluate(side, `(async()=>{ const service = await import("/desktop-notices.js"); const account = ${JSON.stringify(account)}; ${body} })()`);
  const old = `{ id:"before-consent", createdAt:new Date(Date.now()-100).toISOString(), unread:true, channel:"account" }`;
  assert.equal(await code('return await service.notifyDesktop(account, [], () => true)'), 0);
  await command("Browser.setPermission", { permission: { name: "notifications" }, setting: "denied", origin });
  assert.equal(await code('return [service.desktopNotificationsSupported(), Notification.permission, await service.setDesktopPreferences(account, "enable")]')
    .then(pair => pair.join("|")), "true|denied|");
  await command("Browser.setPermission", { permission: { name: "notifications" }, setting: "granted", origin });
  assert.equal(await code('return Notification.permission'), "granted");
  assert.equal(await code(`const before = ${old}; await service.setDesktopPreferences(account, "enable"); return await service.notifyDesktop(account, [before], () => true)`), 0);
  const notice = { id: "synthetic-unread", createdAt: new Date(Date.now() + 1000).toISOString(), unread: true, channel: "account" };
  const preview = { ...notice, channel: "promotion", id: "synthetic-promotion" };
  const deliver = (side, events, allowed = true) => code(`const rows = [];
    const count = await service.notifyDesktop(account, ${JSON.stringify(events)}, () => ${allowed}, alert => {
      rows.push({ title: alert.title, body: alert.body, tag: alert.tag, native: alert instanceof Notification, silent: alert.silent });
      alert.close();
    }); return { count, rows };`, side);
  const race = await Promise.all([deliver(left, [notice, preview]), deliver(right, [notice, preview])]);
  assert.deepEqual(race.map(row => row.count).sort(), [0, 1]);
  assert.deepEqual(race.flatMap(row => row.rows), [{
    title: "pikaanghana", body: "You have a new store update. Open your pikaanghana account to view it.", tag: "pikaanghana-device-account", native: true, silent: true,
  }]);
  assert.equal((await deliver(left, [notice, preview])).count, 0);
  await code('await service.setDesktopPreferences(account, "promotions-on"); return true');
  const freshPreview = { ...preview, id: "new-marketing-preview", createdAt: new Date(Date.now() + 1000).toISOString() };
  assert.deepEqual((await deliver(right, [freshPreview])).rows, [{
    title: "pikaanghana", body: "You have a new campaign preview. Open your pikaanghana account to view it.", tag: "pikaanghana-device-promotion", native: true, silent: true,
  }]);
  assert.equal((await deliver(left, [{ ...notice, id: "stopped" }], false)).count, 0);
  assert.equal(await code('return service.readDesktopPreferences("separate-account")'), null);
  await code('await service.setDesktopPreferences(account,"disable"); return true');
  assert.equal((await deliver(right, [{ ...notice, id: "after-opt-out" }])).count, 0);
  console.log("Chromium verified native desktop notifications, denied permission, opt-in, promotion consent, account isolation, cross-tab de-duplication and opt-out.");
} finally {
  socket?.close();
  chrome.kill();
  await Promise.race([exit, delay(2000)]);
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}
