import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import {
  firebaseGoogleCredential,
  prepareFirebaseAuth,
  signOutFirebase,
} from "@/lib/firebase-auth";
import { logoutPortalSession } from "@/lib/portal-auth";
import "./store-ownership.css";

type Transfer = { email: string; invitationId: string; expiresAt: string };
type Status = { owner: boolean; email: string; pending: Transfer | null };
const endpoint = "/api/v1/account/ownership";
const read = () => commerceApi<{ status: Status | null }>(endpoint);

export function StoreOwnership({ admin = false }: { admin?: boolean }) {
  const [status, setStatus] = useState<Status | null>();
  const [email, setEmail] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    read()
      .then(async (result) => {
        if (!active) return;
        setStatus(result.status);
        if (result.status) {
          await prepareFirebaseAuth("google");
          if (active) setReady(true);
        }
      })
      .catch(() => {
        if (active)
          setError("Could not load ownership settings. Refresh to try again.");
      });
    return () => {
      active = false;
    };
  }, []);

  if (!admin && !status?.pending) return null;
  const pending = status?.pending;
  async function submit() {
    if (!status || !ready || busy) return;
    const action = !status.owner ? "accept" : pending ? "cancel" : "invite";
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const credential = await firebaseGoogleCredential();
      const result = await commerceApi<{ transferred: boolean }>(endpoint, {
        method: "POST",
        body: JSON.stringify({
          action,
          credential,
          ...(pending ? { invitationId: pending.invitationId } : { email }),
        }),
      });
      if (result.transferred) {
        await logoutPortalSession().catch(() => {});
        window.location.assign("/login");
        return;
      }
      setConfirm(false);
      setEmail("");
      setStatus((await read()).status);
      setNotice(
        action === "invite"
          ? "Transfer requested. Share the instructions below with the new owner."
          : "Transfer cancelled.",
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "The change could not be confirmed. Refresh and try again.",
      );
    } finally {
      void signOutFirebase().catch(() => {});
      setBusy(false);
    }
  }

  return (
    <section
      className="panel form-panel store-ownership"
      aria-labelledby="owner-title"
    >
      <h2 id="owner-title">
        {admin ? "Admin email" : "Store ownership invitation"}
      </h2>
      {status === null && admin && (
        <p>
          Sign in as the current owner with Google to change the admin email.
        </p>
      )}
      {status && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p>
            {admin
              ? "Current owner"
              : "You’ve been invited to manage this store as"}{" "}
            <strong>{status.email}</strong>
          </p>
          {pending ? (
            <>
              {admin && (
                <p>
                  Ask <strong>{pending.email}</strong> to sign in with Google
                  and accept in Account → Profile settings. No email was sent.
                </p>
              )}
              <p>
                Expires {new Date(pending.expiresAt).toLocaleString()}.
                Acceptance signs both accounts out and gives the new owner full
                access to customers, orders and settings.
              </p>
            </>
          ) : (
            <>
              <label>
                New admin email
                <input
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="off"
                  placeholder="owner@example.com"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setConfirm(false);
                  }}
                />
              </label>
              <p>
                You keep access until the new owner accepts. The request expires
                after 24 hours.
              </p>
            </>
          )}
          {(!admin || !pending) && (
            <label className="owner-check">
              <input
                type="checkbox"
                required
                checked={confirm}
                onChange={(event) => setConfirm(event.target.checked)}
              />
              <span>
                {admin
                  ? "I understand I’ll lose admin access when the new owner accepts."
                  : "I accept full responsibility for managing this store."}
              </span>
            </label>
          )}
          <button className="primary" type="submit" disabled={!ready || busy}>
            {busy
              ? "Verifying…"
              : !admin
                ? "Verify with Google and accept"
                : pending
                  ? "Verify with Google and cancel transfer"
                  : "Verify with Google and request transfer"}
          </button>
        </form>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
