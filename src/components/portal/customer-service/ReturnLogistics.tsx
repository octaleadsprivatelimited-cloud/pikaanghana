import { useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import type { CustomerReturn } from "./types";

type Photo = NonNullable<CustomerReturn["photos"]>[number];
type Pickup = NonNullable<CustomerReturn["pickup"]>;

export function ReturnPickupSummary({ pickup }: { pickup: Pickup }) {
  return <div className="customer-service-team-note"><b>Return pickup · {pickup.status.toLowerCase()}</b>
    <p>{pickup.courier} · {pickup.trackingNumber}</p>
    {pickup.trackingUrl?.startsWith("https://") && <a href={pickup.trackingUrl} target="_blank" rel="noreferrer">Track pickup</a>}
  </div>;
}

export function ReturnPhotoControls({ returnId, initialPhotos, canUpload, admin }: { returnId: string; initialPhotos: Photo[]; canUpload?: boolean; admin?: boolean }) {
  const [photos, setPhotos] = useState(initialPhotos);
  const [busy, setBusy] = useState(false);
  const path = `/api/v1/${admin ? "admin" : "account"}/returns/${returnId}/photos`;
  const upload = async (file: File) => {
    if (file.size > 6 * 1024 * 1024) { toast.error("The photo must be 6 MB or smaller."); return; }
    setBusy(true);
    try {
      const body = new FormData();
      body.set("image", file);
      const photo = await commerceApi<Photo>(path, { method: "POST", body });
      setPhotos(current => current.some(item => item.id === photo.id) ? current : [...current, photo]);
      toast.success("Return photo saved");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Photo could not be saved"); }
    finally { setBusy(false); }
  };
  const download = async (photo: Photo, index: number) => {
    try {
      const blob = await commerceDownload(`${path}/${photo.id}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `return-photo-${index + 1}.webp`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Photo could not be downloaded"); }
  };
  if (!photos.length && !canUpload) return null;
  return <div className="return-photo-controls">
    {photos.map((photo, index) => <button key={photo.id} type="button" onClick={() => void download(photo, index)}>Download photo {index + 1}</button>)}
    {canUpload && photos.length < 4 && <label>Add return photo<input type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic,image/heif" disabled={busy} onChange={event => {
      const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file);
    }} /></label>}
  </div>;
}

export function AdminReturnLogistics({ returnId, status, canUpdate }: { returnId: string; status: string; canUpdate: boolean }) {
  const path = `/api/v1/admin/returns/${returnId}/logistics`;
  const [data, setData] = useState<{ pickup: Pickup | null; photos: Photo[] }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void commerceApi<{ pickup: Pickup | null; photos: Photo[] }>(path).then(value => {
      if (active && Array.isArray(value?.photos)) setData(value);
    })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Return evidence could not be loaded"); });
    return () => { active = false; };
  }, [path]);
  const update = async (body: object) => {
    setBusy(true); setError("");
    try {
      const pickup = await commerceApi<Pickup>(path, { method: "PUT", body: JSON.stringify(body) });
      setData(value => value && { ...value, pickup });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Pickup could not be updated"); }
    finally { setBusy(false); }
  };
  return <section className="ops-detail-card">
    <h3>Return photos and pickup</h3>
    {error && <p role="alert">{error}</p>}
    {data && <ReturnPhotoControls returnId={returnId} initialPhotos={data.photos} admin />}
    {data?.pickup && <ReturnPickupSummary pickup={data.pickup} />}
    {data && canUpdate && status === "APPROVED" && data.pickup?.status !== "COLLECTED" && <>
      {data.pickup?.status !== "SCHEDULED" ? <form className="pickup-form" onSubmit={event => {
        event.preventDefault();
        const input = new FormData(event.currentTarget);
        void update({ status: "SCHEDULED", courier: input.get("courier"), trackingNumber: input.get("trackingNumber"), trackingUrl: input.get("trackingUrl") || undefined });
      }}>
        <label>Courier<input name="courier" minLength={2} maxLength={100} required disabled={busy} /></label>
        <label>Tracking number<input name="trackingNumber" minLength={3} maxLength={80} pattern="[A-Za-z0-9_\\-]+" required disabled={busy} /></label>
        <label>Tracking link (optional)<input name="trackingUrl" type="url" maxLength={500} disabled={busy} /></label>
        <button type="submit" className="secondary" disabled={busy}>Record scheduled pickup</button>
      </form> : <>
        <button type="button" className="secondary" disabled={busy} onClick={() => void update({ status: "COLLECTED" })}>Record collection</button>{" "}
        <button type="button" className="secondary" disabled={busy} onClick={() => void update({ status: "CANCELLED" })}>Cancel pickup</button>
      </>}
    </>}
  </section>;
}
