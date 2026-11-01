import { useEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";

/** Navigate once after the access check, including during pending route renders. */
export function PortalRedirect({ to }: { to: "/login" | "/account" | "/admin" }) {
  const navigate = useNavigate();
  const destination = useRef<string | null>(null);
  useEffect(() => {
    if (destination.current === to) return;
    destination.current = to;
    void navigate({ to, replace: true });
  }, [navigate, to]);
  return null;
}
