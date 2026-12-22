import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";

export function NewsletterSignup() {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function subscribe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(""); setMessage("");
    setPending(true);
    try {
      await commerceApi<{ subscribed: true }>("/api/v1/newsletter/subscriptions", {
        method: "POST", body: JSON.stringify({ email: email.trim(), consent: true }),
      });
      setEmail("");
      setMessage("You're on the list.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "We couldn't save your subscription. Please try again.");
    } finally { setPending(false); }
  }

  return <form className="newsletter-signup" onSubmit={subscribe} aria-busy={pending}>
    <div className="newsletter-signup-row">
      <input type="email" name="newsletterEmail" aria-label="Email address for newsletter" autoComplete="email" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} placeholder="Your email address" disabled={pending} />
      <button type="submit" aria-describedby="newsletter-notice" disabled={pending}>{pending ? "Saving…" : "Subscribe"} <ArrowRight aria-hidden="true" /></button>
    </div>
    <p id="newsletter-notice">Subscribe for occasional emails about new collections and styling tips. <Link to="/privacy">Privacy policy</Link></p>
    {message && <p className="newsletter-feedback" role="status">{message}</p>}
    {error && <p className="newsletter-feedback newsletter-error" role="alert">{error}</p>}
  </form>;
}
