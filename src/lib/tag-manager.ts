import { tagManagerChannel, tagManagerContainer, tagManagerFramePath, type TagManagerSignal } from "../../commerce-api/src/tag-manager-contract";

let frame: HTMLIFrameElement | undefined;
let currentContainer: string | undefined;
let ready = false;
let pending: TagManagerSignal[] = [];
function accept(event: MessageEvent) {
  if (!frame || event.source !== frame.contentWindow || event.origin !== "null" || event.data?.channel !== tagManagerChannel || event.data.type !== "ready") return;
  ready = true;
  const retained = pending;
  pending = [];
  for (const signal of retained) send(signal);
}
function send(signal: TagManagerSignal) {
  frame?.contentWindow?.postMessage({ channel: tagManagerChannel, type: "event", signal }, "*");
}
export function stopTagManager() {
  if (typeof window !== "undefined" && frame) window.removeEventListener("message", accept);
  frame?.remove();
  frame = undefined;
  ready = false;
  pending = [];
  currentContainer = undefined;
}
export function startTagManager(container: string) {
  if (typeof document === "undefined" || !document.body || !tagManagerContainer.test(container)) return false;
  if (frame && currentContainer === container) return true;
  stopTagManager();
  const next = document.createElement("iframe");
  next.title = "Store tag manager";
  next.hidden = true;
  next.setAttribute("sandbox", "allow-scripts");
  next.referrerPolicy = "no-referrer";
  next.src = tagManagerFramePath;
  frame = next;
  currentContainer = container;
  window.addEventListener("message", accept);
  document.body.appendChild(next);
  return true;
}
export function signalTagManager(signal: TagManagerSignal) {
  if (!frame) return false;
  if (ready) send(signal);
  else if (pending.length < 30) pending.push(signal);
  return ready || pending.includes(signal);
}
