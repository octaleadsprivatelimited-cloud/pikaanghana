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
    const { pathname, hash } = window.location;
    const returnTo = pathname === "/admin/landing-pages" || (pathname === "/admin/settings" && hash === "#find-your-style")
      ? pathname + (pathname === "/admin/settings" ? hash : "") : undefined;
    if (staff && to === "/login") void navigate({ to, search: { staff: 1, returnTo }, replace: true });
    else void navigate({ to, replace: true });
  }, [navigate, to, staff]);
  return null;
}
