import { useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";

export function WishlistActions({ empty = false }: { empty?: boolean }) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const update = async (revoke: boolean) => {
    setBusy(true);
    try {
      if (revoke) {
        await commerceApi("/api/v1/wishlist/share-link/current", { method: "DELETE" });
        setLink(""); toast.success("Wishlist link revoked");
      } else {
        const { token } = await commerceApi<{ token: string }>("/api/v1/wishlist/share", { method: "POST" });
        setLink(new URL(`/shared-wishlist#share=${token}`, window.location.origin).href);
      }
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not update the wishlist link"); }
    finally { setBusy(false); }
  };
  return <div className="wishlist-actions">
    {!empty && <button className="secondary" type="button" disabled={busy} onClick={() => void update(false)}>{link ? "Replace share link" : "Create share link"}</button>}{" "}
    <button className="secondary" type="button" disabled={busy} onClick={() => void update(true)}>Revoke share link</button>
    {link && <div><label>Share link (expires in 30 days)<input value={link} onFocus={event => event.currentTarget.select()} readOnly /></label>
      <button type="button" className="secondary" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast.success("Link copied")).catch(() => toast.info("Select and copy the link."))}>Copy link</button></div>}
  </div>;
}
