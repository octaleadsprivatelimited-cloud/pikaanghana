import {
  analyticsPreviewChannel, analyticsPreviewPath, previewEvents, previewProviderLabels, previewSurfaces,
  type AnalyticsPreviewRecord, type AnalyticsPreviewSignal,
} from "../../commerce-api/src/analytics-preview-contract";
import { findPreviewProtocolEvent, localAdProviderNames, type LocalAdProvider } from "../../commerce-api/src/local-ad-preview-contract";

const sampleKey = "pikaanghana_analytics_preview";
const maxSamples = 30;
const localHost = new Set(["localhost", "127.0.0.1", "[::1]"]);
let frame: HTMLIFrameElement | undefined;
let ready = false;
let pending: AnalyticsPreviewSignal[] = [];

function validSignal(signal: unknown): signal is AnalyticsPreviewSignal {
  if (!signal || typeof signal !== "object") return false;
  const value = signal as AnalyticsPreviewSignal;
  return Object.hasOwn(previewProviderLabels, value.provider) && previewEvents.includes(value.event) && previewSurfaces.includes(value.surface);
}
export function readAnalyticsPreview(): AnalyticsPreviewRecord[] {
  try {
    const entries: unknown = JSON.parse(sessionStorage.getItem(sampleKey) || "[]");
    return Array.isArray(entries) ? entries.filter((item): item is AnalyticsPreviewRecord => validSignal(item) && "at" in item && Number.isFinite(item.at)).slice(-maxSamples) : [];
  } catch { return []; }
}
export function clearAnalyticsPreview(provider?: AnalyticsPreviewSignal["provider"]) {
  try {
    if (provider) sessionStorage.setItem(sampleKey, JSON.stringify(readAnalyticsPreview().filter(row => row.provider !== provider)));
    else sessionStorage.removeItem(sampleKey);
  } catch { /* Browser storage is optional. */ }
}
function publish(signal: AnalyticsPreviewSignal) {
  frame?.contentWindow?.postMessage({ channel: analyticsPreviewChannel, type: "event", signal }, "*");
}
function recordSample({ provider, event, surface, itemCount }: AnalyticsPreviewSignal) {
  const adapter = localAdProviderNames.find(name => name === provider) as LocalAdProvider | undefined;
  const providerEvent = adapter && findPreviewProtocolEvent(adapter, event);
  if (adapter && !providerEvent) return;
  try { sessionStorage.setItem(sampleKey, JSON.stringify([...readAnalyticsPreview(), { provider, event, surface, itemCount, providerEvent, adapter, at: Date.now() }].slice(-maxSamples))); }
  catch { /* Browser storage is optional. */ }
}
function receive(event: MessageEvent) {
  if (!frame || event.source !== frame.contentWindow || event.origin !== "null" || event.data?.channel !== analyticsPreviewChannel) return;
  if (event.data.type === "ready") {
    ready = true;
    for (const signal of pending.splice(0)) publish(signal);
  } else if (event.data.type === "sample" && validSignal(event.data.signal)) {
    recordSample(event.data.signal);
  }
}
export function stopAnalyticsPreview() {
  if (!frame) return;
  window.removeEventListener("message", receive);
  frame.remove();
  frame = undefined;
  ready = false;
  pending = [];
}
export function signalAnalyticsPreview(signal: AnalyticsPreviewSignal) {
  if (typeof window === "undefined" || !localHost.has(window.location.hostname) || !document.body) return false;
  if (signal.provider === "CLARITY" && signal.event === "recording_stop") {
    // Teardown runs synchronously before a private route renders. Keep its
    // already-sanitized boundary marker when the frame is being removed.
    recordSample(signal);
    return true;
  }
  if (!frame) {
    frame = document.createElement("iframe");
    frame.title = "Local analytics preview";
    frame.hidden = true;
    frame.referrerPolicy = "no-referrer";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = analyticsPreviewPath;
    window.addEventListener("message", receive);
    document.body.appendChild(frame);
  }
  if (ready) publish(signal);
  else if (pending.length < maxSamples) pending.push(signal);
  else return false;
  return true;
}
