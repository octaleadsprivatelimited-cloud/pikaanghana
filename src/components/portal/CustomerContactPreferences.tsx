import { useEffect, useState, type FormEvent } from "react";
import { commerceApi, commerceDownload } from "@/lib/commerce-api";
import { checkoutMobileInput } from "@/lib/checkout-autofill";
import { openAnalyticsPreferences } from "@/lib/analytics";

type Profile = {
  name: string;
  email: string | null;
  contactMobile: string | null;
  contactEmail: string | null;
  marketingConsent: boolean;
  newsletterSubscribed: boolean | null;
  smsMarketingConsent: boolean;
  profileImage: string | null;
};

const profilePath = "/api/v1/account/profile";

export function CustomerContactPreferences({ onSaved }: { onSaved?: (profile: Profile) => void }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "saving" | "error">("loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [dirtyImage, setDirtyImage] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    commerceApi<Profile>(profilePath, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      setProfile(result);
      setStatus("ready");
    }).catch(reason => {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : "Your profile could not be loaded.");
      setStatus("error");
    });
    return () => controller.abort();
  }, [revision]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || status !== "ready") return;
    setStatus("saving");
    setError("");
    setNotice("");
    try {
      const current = await commerceApi<Profile>(profilePath, {
        method: "PATCH",
        body: JSON.stringify({ name: profile.name, contactMobile: profile.contactMobile || null, contactEmail: profile.contactEmail || null, marketingConsent: profile.marketingConsent, ...(profile.newsletterSubscribed === null ? {} : { newsletterSubscribed: profile.newsletterSubscribed }), smsMarketingConsent: profile.smsMarketingConsent, ...(dirtyImage ? { profileImage: profile.profileImage } : {}) }),
      });
      setProfile(current);
      setDirtyImage(false);
      onSaved?.(current);
      setNotice("Profile and preferences saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Your changes could not be saved.");
    } finally {
      setStatus("ready");
    }
  }

  function selectImage(file?: File) {
    if (!file) return;
    if (file.size > 500 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPEG, PNG or WebP image up to 500 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setError("The image could not be read.");
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const value = reader.result;
      setProfile(current => current ? { ...current, profileImage: value } : current);
      setDirtyImage(true);
      setError("");
    };
    reader.readAsDataURL(file);
  }

  async function downloadData() {
    if (downloading) return;
    setDownloading(true);
    setDownloadError("");
    try {
      const blob = await commerceDownload("/api/v1/account/data-export");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "pikaanghana-account-data.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setDownloadError(reason instanceof Error ? reason.message : "Account data could not be downloaded.");
    } finally {
      setDownloading(false);
    }
  }

  return <section className="panel form-panel account-contact-preferences" aria-busy={status === "loading" || status === "saving"}>
    <div className="panel-head"><div><h2>Contact and preferences</h2><p>Update your checkout contact and account marketing choices.</p></div></div>
    {status === "loading" && <p className="account-auth-loading" role="status">Loading your profile…</p>}
    {status === "error" && <div className="form-panel"><p className="account-auth-error" role="alert">{error}</p><button className="secondary" type="button" onClick={() => { setError(""); setStatus("loading"); setRevision(value => value + 1); }}>Try again</button></div>}
    {profile && <form className="form-panel" onSubmit={save}>
      <fieldset disabled={status === "saving"}>
        {profile.profileImage && <img src={profile.profileImage} width={88} height={88} alt="Your profile photo" />}
        <label>Profile photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => selectImage(event.target.files?.[0])} /></label>
        {profile.profileImage && <button type="button" className="secondary" onClick={() => { setProfile({ ...profile, profileImage: null }); setDirtyImage(true); }}>Remove profile photo</button>}
        <label>Your name<input autoComplete="name" required minLength={2} maxLength={100} value={profile.name} onChange={event => setProfile({ ...profile, name: event.target.value })} /></label>
        <label>Account email<input autoComplete="email" readOnly value={profile.email || ""} placeholder="No verified email connected" /></label>
        <label>Order contact email <input type="email" maxLength={254} value={profile.contactEmail || ""} onChange={event => setProfile({ ...profile, contactEmail: event.target.value || null })} placeholder="Use your verified sign-in email" /></label>
        <label>Delivery contact phone<input type="tel" autoComplete="tel-national" inputMode="tel" pattern="[6-9][0-9]{9}" value={checkoutMobileInput(profile.contactMobile || "")} onChange={event => setProfile({ ...profile, contactMobile: checkoutMobileInput(event.target.value) || null, smsMarketingConsent: false })} aria-describedby="contact-phone-note" /></label>
        <p id="contact-phone-note">Optional Indian mobile number for delivery. Your sign-in methods are managed separately below.</p>
        <label className="account-preference-check"><input type="checkbox" checked={profile.marketingConsent} onChange={event => setProfile({ ...profile, marketingConsent: event.target.checked })} /> Receive store news and promotional emails through my account</label>
        {profile.newsletterSubscribed !== null && <label className="account-preference-check"><input type="checkbox" checked={profile.newsletterSubscribed} onChange={event => setProfile({ ...profile, newsletterSubscribed: event.target.checked })} /> Subscribe my verified email to the separate store newsletter</label>}
        <label className="account-preference-check"><input type="checkbox" disabled={checkoutMobileInput(profile.contactMobile || "").length !== 10} checked={profile.smsMarketingConsent} onChange={event => setProfile({ ...profile, smsMarketingConsent: event.target.checked })} /> Save my preference for promotional SMS at my delivery number</label>
        <button className="primary" type="submit">{status === "saving" ? "Saving…" : "Save changes"}</button>
      </fieldset>
      {error && <p className="account-auth-error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </form>}
    <div className="account-cookie-preferences">
      <button className="secondary" type="button" disabled={downloading} onClick={() => void downloadData()}>{downloading ? "Preparing download…" : "Download my account data"}</button>
      <button className="secondary" type="button" onClick={openAnalyticsPreferences}>Cookie preferences</button>
      {downloadError && <p className="account-auth-error" role="alert">{downloadError}</p>}
    </div>
  </section>;
}
