import { useEffect, useRef, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { landingUploadLimit, youtubeId, type ContentBlock } from "../../../commerce-api/src/content-layout-contract";

export function LandingMediaInput({ block, update }: { block: ContentBlock; update: (change: Partial<ContentBlock>) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const image = block.kind === "IMAGE";
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    fileInput.current?.setCustomValidity(busy ? "Wait for the upload to finish." : !image && !block.video ? "Upload a video before saving." : "");
  }, [busy, block.video, image]);
  const latest = useRef(update);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => { latest.current = update; }, [update]);
  useEffect(() => () => pending.current?.abort(), []);
  const youtube = block.kind === "YOUTUBE";
  async function upload(file: File) {
    if (file.size > landingUploadLimit) return setError("Choose a file of 5 MB or less.");
    if (image ? !file.type.startsWith("image/") : file.type !== "video/mp4")
      return setError(image ? "Choose a supported image." : "Choose an MP4 video.");
    const controller = new AbortController();
    pending.current = controller;
    const body = new FormData();
    body.append("file", file);
    setBusy(true);
    setError("");
    try {
      const result = await commerceApi<{path: string}>("/api/v1/admin/content/media", { method: "POST", body, signal: controller.signal });
      if (!controller.signal.aborted) latest.current(image ? { image: result.path } : { video: result.path });
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Upload failed.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <>
    {youtube ? <label>YouTube URL
      <input type="url" required maxLength={500} value={block.video ?? ""} placeholder="https://www.youtube.com/watch?v=…" onChange={event => {
        const value = event.target.value.trim();
        event.target.setCustomValidity(value && !youtubeId(value) ? "Enter a valid YouTube video link." : "");
        update({ video: value });
      }} />
    </label> : <label>{image ? "Upload image" : "Upload MP4"} · 5 MB maximum
      <input type="file" ref={fileInput} style={{maxWidth:"100%"}} aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); }} accept={image ? "image/jpeg,image/png,image/webp,image/avif" : "video/mp4"}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }} />
      {busy && <small role="status">Uploading…</small>}
      {error && <small role="alert">{error}</small>}
    </label>}
    {!image && <>
      {!youtube && (block.video ? <video src={block.video} controls playsInline preload="metadata" style={{ width: "100%", maxHeight: "16rem" }} /> : <small>Upload a video before saving.</small>)}
      <label><input type="checkbox" checked={block.autoplay ?? false} onChange={event => update({ autoplay: event.target.checked })} /> Autoplay</label>
      <label><input type="checkbox" checked={block.muted ?? true} onChange={event => update({ muted: event.target.checked })} /> Start muted</label>
      {block.autoplay && block.muted === false && <small>Browsers may require a tap to play videos with sound.</small>}
    </>}
  </>;
}
