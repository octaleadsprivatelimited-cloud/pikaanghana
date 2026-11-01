import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";

export function NewsletterSignup() {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(""); setMessage("");
    if (!consent) { setError("Please agree to receive our newsletter."); return; }
    setPending(true);
    try {
      await commerceApi<{ subscribed: true }>("/api/v1/newsletter/subscriptions", {
        method: "POST", body: JSON.stringify({ email, consent }),
      });
      setEmail(""); setConsent(false);
      setMessage("You're on the list. Your newsletter subscription is saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We couldn't save your subscription. Please try again.");
    } finally { setPending(false); }
  }

  return <form className="newsletter-signup" onSubmit={subscribe} aria-busy={pending}>
    <div className="newsletter-signup-row">
      <input type="email" name="newsletterEmail" aria-label="Email address for newsletter" autoComplete="email" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} placeholder="Your email address" disabled={pending} />
      <button type="submit" disabled={pending}>{pending ? "Saving…" : "Join the list"} <ArrowRight aria-hidden="true" /></button>
    </div>
    <label className="newsletter-consent"><input type="checkbox" required checked={consent} onChange={event => setConsent(event.target.checked)} disabled={pending} /><span>I agree to receive occasional collection news and styling emails. Read our <Link to="/privacy">privacy policy</Link>.</span></label>
    {message && <p className="newsletter-feedback" role="status">{message}</p>}
    {error && <p className="newsletter-feedback newsletter-error" role="alert">{error}</p>}
  </form>;
}
