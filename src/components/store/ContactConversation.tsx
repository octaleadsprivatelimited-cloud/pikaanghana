import { useCallback, useEffect, useState } from "react";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";
import { storefrontPreview } from "@/lib/storefront-preview";
import "./product-discovery.css";

type Conversation = { id: string; number: string; subject: string; status: string; messages: { id: string; body: string; fromStaff: boolean; createdAt: string }[] };
type ContactAccess = { id: string; token: string };
const contactPath = "/api/v1/storefront/contact";
const storageKey = "pikaanghana:contact-session";

export function ContactConversation() {
  const [access, setAccess] = useState<ContactAccess>();
  const [conversation, setConversation] = useState<Conversation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (saved?.id && saved?.token) setAccess(saved);
    } catch { /* The form is usable without browser storage. */ }
  }, []);
  const forget = useCallback(() => {
    try { sessionStorage.removeItem(storageKey); } catch { /* Browser storage is optional. */ }
    setConversation(undefined); setAccess(undefined);
  }, []);
  useEffect(() => {
    if (!access) return;
    let current = true;
    const latest = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const ticket = await commerceApi<Conversation>(`${contactPath}/${access.id}`, { headers: { "X-Support-Session": access.token } });
        if (current) setConversation(ticket);
      } catch (failure) {
        if (current && failure instanceof CommerceApiError && failure.status === 404) { forget(); setError("This conversation has expired."); }
      }
    };
    void latest();
    const timer = window.setInterval(() => void latest(), 8000);
    return () => { current = false; window.clearInterval(timer); };
  }, [access, forget]);
  if (storefrontPreview) return null;
  return <section className="contact-conversation product-reviews" aria-label="Contact form">
    <h2>{conversation ? "Support conversation" : "Send a message"}</h2>
    {error && <p role="alert">{error}</p>}
    {conversation && access ? <>
      <p><b>{conversation.subject}</b> · {conversation.number} · {conversation.status.toLowerCase().replaceAll("_", " ")}</p>
      <ol aria-live="polite">{conversation.messages.map(message => <li key={message.id}><b>{message.fromStaff ? "Store support" : "You"}</b><p>{message.body}</p></li>)}</ol>
      {conversation.status !== "CLOSED" && <form onSubmit={async event => {
        event.preventDefault(); setError(""); setBusy(true);
        const form = event.currentTarget;
        try {
          const result = await commerceApi<Conversation>(`${contactPath}/${access.id}/replies`, { method: "POST", headers: { "X-Support-Session": access.token }, body: JSON.stringify({ message: new FormData(form).get("message") }) });
          setConversation(result); form.reset();
        } catch (failure) { setError(failure instanceof Error ? failure.message : "The reply could not be sent."); }
        finally { setBusy(false); }
      }}>
        <label>Reply<textarea name="message" required maxLength={3000} /></label><button disabled={busy}>Send reply</button>
      </form>}
      <button type="button" disabled={busy} onClick={() => { forget(); setError(""); }}>Start a new conversation</button>
    </> : access ? <p role="status">Opening your conversation… <button type="button" onClick={forget}>Start a new conversation</button></p> : <form onSubmit={async event => {
      event.preventDefault(); setError(""); setBusy(true);
      const form = new FormData(event.currentTarget);
      try {
        const { token, ...ticket } = await commerceApi<Conversation & { token: string }>(contactPath, { method: "POST",
          body: JSON.stringify({ email: form.get("email"), subject: form.get("subject"), message: form.get("message") }) });
        const session = { id: ticket.id, token };
        setConversation(ticket); setAccess(session);
        try { sessionStorage.setItem(storageKey, JSON.stringify(session)); } catch { /* Current page access stays available. */ }
      } catch (failure) { setError(failure instanceof Error ? failure.message : "The request could not be sent."); }
      finally { setBusy(false); }
    }}>
      <p>Check for replies from this tab, or use your account to keep a support history.</p>
      <label>Email<input name="email" type="email" maxLength={254} required /></label>
      <label>Subject<input name="subject" minLength={3} maxLength={120} required /></label>
      <label>Message<textarea name="message" minLength={10} maxLength={3000} required /></label>
      <button disabled={busy}>Send message</button>
    </form>}
  </section>;
}
