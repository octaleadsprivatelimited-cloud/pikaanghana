import { useRef, useState } from "react";
import { Share2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { socialShareUrl, socialChannels, type SocialChannel } from "../../../commerce-api/src/social-sharing-contract";
import "./product-share.css";

export function ProductShare({ path, title }: { path: string; title: string }) {
  const [url, setUrl] = useState("");
  const [notice, setNotice] = useState("");
  const [nativeAvailable, setNativeAvailable] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  async function copy() {
    try { await navigator.clipboard.writeText(url); setNotice("Product link copied."); }
    catch { input.current?.focus(); input.current?.select(); setNotice("Link selected. Copy it from the field."); }
  }
  return <Dialog onOpenChange={open => {
    setNotice("");
    if (open) {
      setUrl(new URL(path, window.location.origin).href);
      setNativeAvailable(typeof navigator.share === "function");
    }
  }}>
    <DialogTrigger asChild><button className="product-share" type="button"><Share2 aria-hidden="true" size={16} /> Share product</button></DialogTrigger>
    <DialogContent className="product-share-dialog">
      <DialogHeader><DialogTitle>Share product</DialogTitle><DialogDescription>{title}</DialogDescription></DialogHeader>
      <div className="product-share-options" aria-label="Share destinations">
        {nativeAvailable && <button type="button" onClick={async () => {
          try { await navigator.share({ title, url }); }
          catch (error) { if (!(error instanceof DOMException && error.name === "AbortError")) setNotice("Device sharing is unavailable. Choose a destination or copy the link."); }
        }}>Device sharing</button>}
        {url && Object.entries(socialChannels).map(([channel, label]) => <a key={channel} href={socialShareUrl(channel as SocialChannel, url, title)}
          {...(channel !== "email" && { target: "_blank", rel: "noopener noreferrer" })}>{label}</a>)}
      </div>
      <label className="product-share-copy">Product link<input ref={input} type="url" readOnly value={url} onFocus={event => event.currentTarget.select()} /></label>
      <button className="product-share-copy-button" type="button" onClick={() => void copy()}>Copy product link</button>
      {notice && <p role="status">{notice}</p>}
    </DialogContent>
  </Dialog>;
}
