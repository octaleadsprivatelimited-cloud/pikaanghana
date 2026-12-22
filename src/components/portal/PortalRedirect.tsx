import { useEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";

/** Navigate once after the access check, including during pending route renders. */
export function PortalRedirect({ to, staff = false }: { staff?: boolean; to: "/login" | "/account" | "/admin" }) {
  const navigate = useNavigate();
  const destination = useRef<string | null>(null);
  useEffect(() => {
    const path = staff && to === "/login" ? "/login?staff=1" : to;
    if (destination.current === path) return;
    destination.current = path;
    if (staff && to === "/login") void navigate({ to, search: { staff: 1, ...(window.location.pathname === "/admin/landing-pages" && { returnTo: "/admin/landing-pages" }) }, replace: true });
    else void navigate({ to, replace: true });
  }, [navigate, to, staff]);
  return null;
}
