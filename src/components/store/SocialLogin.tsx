import { useEffect, useRef, useState } from "react";
import { FaApple, FaFacebook } from "react-icons/fa6";
import { FcGoogle } from "react-icons/fc";
import { commerceApi, CommerceApiError } from "@/lib/commerce-api";
import { prepareSocialLogin, socialCredential, socialProviders, type SocialProvider } from "@/lib/firebase-auth";

const options = {
  google: { name: "Google", icon: <FcGoogle /> },
  apple: { name: "Apple", icon: <FaApple /> },
  microsoft: { name: "Microsoft", icon: <svg viewBox="0 0 21 21">
    <path fill="#f25022" d="M0 0h10v10H0z" /><path fill="#7fba00" d="M11 0h10v10H11z" />
    <path fill="#00a4ef" d="M0 11h10v10H0z" /><path fill="#ffb900" d="M11 11h10v10H11z" />
  </svg> },
  facebook: { name: "Facebook", icon: <FaFacebook color="#1877f2" /> },
};

type Session = { accessToken: string; user: { role: string } };

export function SocialLogin({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [enabled, setEnabled] = useState<SocialProvider[] | null>(null);
  const [busy, setBusy] = useState<SocialProvider | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    prepareSocialLogin().then(list => {
      if (active) setEnabled(list);
    }).catch(() => {
      if (active) setError("Couldn’t load sign-in options. Try again or use email.");
    });
    return () => { active = false; };
  }, [attempt]);

  async function login(key: SocialProvider) {
    if (inFlight.current || !enabled?.includes(key)) return;
    inFlight.current = true;
    setBusy(key);
    setError("");
    try {
      const credential = await socialCredential(key);
      const session = await commerceApi<Session>("/api/v1/auth/" + key, {
        method: "POST", body: JSON.stringify({ credential }),
      });
      onSignedIn(session);
    } catch (reason) {
      const code = reason && typeof reason === "object" && "code" in reason ? reason.code : "";
      if (code === "auth/popup-blocked") setError("Allow pop-ups for this site and try again.");
      else if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
        setError(reason instanceof CommerceApiError && reason.status === 409
          ? "Use your existing sign-in method for this email address."
          : options[key].name + " sign-in couldn’t be completed. Try again or use email.");
      }
      setBusy(null);
      inFlight.current = false;
    }
  }

  return <div className="social-login" role="group" aria-label="Sign in with another account">
    <div className="social-options" aria-busy={busy !== null || (!enabled && !error)}>
      {socialProviders.map(key => {
        const option = options[key];
        const unavailable = enabled && !enabled.includes(key);
        return <button key={key} type="button" disabled={!!busy || !enabled || !!unavailable}
          aria-label={"Continue with " + option.name + (unavailable ? " (unavailable)" : "")}
          onClick={() => void login(key)}>
          <span aria-hidden="true">{option.icon}</span>
          <span className="social-label">{busy === key ? "Signing in…" : option.name}</span>
        </button>;
      })}
    </div>
    {busy && <p className="social-progress" role="status">Signing in with {options[busy].name}…</p>}
    {error && <p role="alert">{error} {!enabled && <button type="button" onClick={() => {
      setError(""); setAttempt(n => n + 1);
    }}>Retry</button>}</p>}
    {enabled && enabled.length < socialProviders.length && <p>Dimmed options aren’t available yet.</p>}
    <div className="social-divider">{enabled?.length ? "or use email" : "Sign in with email"}</div>
  </div>;
}
