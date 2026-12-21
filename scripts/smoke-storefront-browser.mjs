import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const base = new URL(process.env.STOREFRONT_BROWSER_URL || "http://127.0.0.1:5190");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "Run this smoke check against a local storefront.");
const chromePath = process.env.CHROMIUM_BIN || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/usr/bin/chromium");
await access(chromePath);
const profile = await mkdtemp(join(tmpdir(), "pika-storefront-check-"));
const chrome = spawn(chromePath, [
  "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-search-engine-choice-screen",
  "--disable-background-networking", "--no-proxy-server", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
], { stdio: "ignore" });
let socket;

try {
  let endpoint;
  for (let attempt = 0; attempt < 50; attempt++) {
    endpoint = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    if (endpoint) break;
    await wait(100);
  }
  assert.ok(endpoint, "Chromium debugger opened.");
  const [port] = endpoint.split("\n");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  await once(socket, "open");
  let id = 0;
  const requests = new Map();
  const observed = [];
  socket.onmessage = event => {
    const packet = JSON.parse(event.data);
    if (packet.method === "Network.requestWillBeSent") observed.push(packet.params.request.url);
    const request = requests.get(packet.id);
    if (request) {
      requests.delete(packet.id);
      if (packet.error) request.reject(new Error(packet.error.message));
      else request.resolve(packet.result);
    }
  };

  const command = (method, params = {}) => new Promise((resolve, reject) => {
    const next = ++id;
    requests.set(next, { resolve, reject });
    socket.send(JSON.stringify({ id: next, method, params }));
  });
  const evaluate = async expression => {
    const result = await command("Runtime.evaluate", { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  async function until(expression, message) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(expression).catch(() => false)) return;
      await wait(150);
    }
    throw new Error(message);
  }
  async function key(key, windowsVirtualKeyCode) {
    for (const type of ["keyDown", "keyUp"]) {
      await command("Input.dispatchKeyEvent", { type, key, code: key === " " ? "Space" : key, windowsVirtualKeyCode,
        ...(type === "keyDown" && key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}),
      });
    }
  }
  const navigate = path => command("Page.navigate", { url: new URL(path, base).href });
  const menuLabel = "Open navigation";
  const menu = `document.querySelector('button[aria-label="${menuLabel}"]')`;
  const privacyDialog = "document.querySelector('dialog.analytics-consent')";
  const cookie = "[...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cookie preferences' && button.getClientRects().length)";
  const consentStorage = "pikaanghana_tracking_consent_v1";
  const hydrated = "element => Object.keys(element).some(name => name.startsWith('__reactProps'))";

  await command("Page.enable");
  await command("Network.enable");
  await command("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem(${JSON.stringify(consentStorage)}, JSON.stringify({version:1,analytics:false,advertising:false,updatedAt:Date.now()}));` });
  await navigate("/");
  await until("Boolean(document.querySelector('main') && document.querySelector('.store-skip-link'))", "Home storefront loads.");
  await key("Tab", 9);
  await until("document.activeElement?.classList.contains('store-skip-link')", "Skip link is the first keyboard stop.");
  await key("Enter", 13);
  await until("document.activeElement?.tagName === 'MAIN'", "Skip link transfers keyboard focus to the main landmark.");
  await command("Emulation.setDeviceMetricsOverride", { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
  await command("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });

  for (const path of ["/shop", "/cart", "/login", "/privacy", "/a-page-missing-by-design"]) {
    await navigate(path);
    await until(`location.pathname === ${JSON.stringify(path)} && Boolean(document.querySelector('main'))`, `${path} renders a main landmark.`);
    assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), `${path} fits 360 pixels.`);
  }
  await navigate("/shop");
  await until(`Boolean(${menu} && ${menu}.getClientRects().length && ((${hydrated})(${menu})))`, "Mobile storefront navigation is ready.");
  await evaluate(`${menu}.focus()`);
  assert.equal(await evaluate(`document.activeElement === ${menu}`), true);
  await key(" ", 32);
  await until("Boolean(document.querySelector('#mobile-store-navigation'))", "Space opens the mobile menu.");
  await until("Boolean(document.activeElement?.closest('#mobile-store-navigation'))", "Mobile menu moves keyboard focus to its links.");
  await key("Escape", 27);
  await until(`document.activeElement === ${menu} && ${menu}.getAttribute('aria-expanded') === 'false'`, "Escape restores the mobile menu opener's focus.");

  await navigate("/privacy");
  await until(`Boolean(${cookie} && ${privacyDialog} && ((${hydrated})(${cookie})))`, "Cookie preferences are ready.");
  await evaluate(`const trigger = ${cookie}; trigger.focus(); trigger.click();`);
  await until(`Boolean(${privacyDialog}.open)`, "Cookie preferences open as a modal.");
  assert.equal(await evaluate("document.activeElement.id"), "privacy-dialog-title");
  assert.ok(await evaluate(`${privacyDialog}.getBoundingClientRect().right <= innerWidth`), "The privacy dialog fits the mobile viewport.");
  await key("Escape", 27);
  await until(`!${privacyDialog}.open && document.activeElement === (${cookie})`, "Privacy dialog returns focus after Escape.");
  assert.ok(!observed.some(url => /google-analytics|googletagmanager|clarity\.ms|connect\.facebook|\/storefront\/(?:traffic|tag-manager\/frame)/.test(url)), "Essential-only preferences produce no optional analytics requests.");

  console.log("Chromium browser checks passed for storefront landmarks, 360px route widths, mobile menu keyboard handling, and privacy preferences.");
} finally {
  socket?.close();
  if (chrome.exitCode === null && chrome.signalCode === null) {
    chrome.kill();
    await once(chrome, "exit");
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
}
