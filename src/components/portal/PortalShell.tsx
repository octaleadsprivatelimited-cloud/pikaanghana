import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { LogOut, Menu, Search, ShoppingBag, X } from "lucide-react";
import { Link } from "@tanstack/react-router";
import * as Dialog from "@radix-ui/react-dialog";
import { useStorefrontConfig } from "@/lib/storefront-config";

export function PortalShell({
  title, subtitle, nav, active, onNavigate, portalPath = "/admin",
  userName = "Signed-in user", userRole = "Portal access", onLogout, signingOut = false, children,
}: {
  title: string; subtitle: string; nav: Array<[string, ReactNode]>; active: string;
  onNavigate?: (label: string) => void; portalPath?: "/admin" | "/account";
  userName?: string; userRole?: string; onLogout?: () => void; signingOut?: boolean; children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState("");
  const [searchMessage, setSearchMessage] = useState("");
  const portal = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const mobileQuery = useRef<MediaQueryList | null>(null);
  const searchMessageId = useId();
  const storefront = useStorefrontConfig();
  const initials = (name: string) => name.split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase();
  useEffect(() => {
    const query = window.matchMedia("(max-width: 700px)");
    mobileQuery.current = query;
    const update = () => { setMobile(query.matches); if (!query.matches) setMenuOpen(false); };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const navigateFromSearch = () => {
    const query = search.trim().toLowerCase();
    if (!query) { setSearchMessage("Enter a section name."); return; }
    const match = nav.find(([label]) => label.toLowerCase().includes(query));
    if (!match) { setSearchMessage("No section matches “" + search.trim() + "”."); return; }
    onNavigate?.(match[0]); setSearch(""); setSearchMessage(""); setMenuOpen(false);
  };
  const brand = <>{storefront.logoUrl && storefront.logoUrl !== "/favicon.svg" ? <img src={storefront.logoUrl} alt="" /> : null}<span>{storefront.storeName}</span></>;
  const links = <nav className="portal-nav" aria-label={portalPath === "/account" ? "Account sections" : "Admin sections"}>
    {nav.map(([label, icon]) => portalPath === "/admin" ? <Link key={label} aria-label={label} aria-current={label === active ? "page" : undefined} to="/admin/$section" params={{ section: label.toLowerCase().replaceAll(" ", "-") }} onClick={() => setMenuOpen(false)} className={label === active ? "active" : ""}>{icon}<span>{label}</span>{label === active && <i />}</Link> : <Link key={label} aria-label={label} aria-current={label === active ? "page" : undefined} to={portalPath} search={{ tab: label }} onClick={() => setMenuOpen(false)} className={label === active ? "active" : ""}>{icon}<span>{label}</span>{label === active && <i />}</Link>)}
  </nav>;
  const user = <div className="portal-user"><div>{initials(userName)}</div><span><b>{userName}</b><small>{userRole}</small></span>{onLogout && <button className="portal-logout" type="button" onClick={onLogout} disabled={signingOut} aria-label="Sign out" title="Sign out"><LogOut /></button>}</div>;
  return <Dialog.Root open={menuOpen && mobile} onOpenChange={setMenuOpen}>
    <div className="portal portal-workspace" data-portal={portalPath === "/admin" ? "admin" : "account"} ref={portal}>
      <aside className="portal-desktop-sidebar" aria-label={portalPath === "/account" ? "Account navigation" : "Admin navigation"}>
        <Link to="/" className="portal-logo portal-desktop-logo">{brand}</Link>{links}{user}
      </aside>
      <Dialog.Portal container={portal.current}>
        <Dialog.Overlay className="portal-mobile-backdrop" />
        <Dialog.Content className="portal-mobile-drawer" aria-describedby={undefined} onCloseAutoFocus={event => {
          if (!mobileQuery.current?.matches) { event.preventDefault(); heading.current?.focus({ preventScroll: true }); }
        }}>
          <Dialog.Title className="sr-only">{portalPath === "/account" ? "Account navigation" : "Admin navigation"}</Dialog.Title>
          <div className="portal-mobile-head"><Link to="/" className="portal-logo">{brand}</Link><Dialog.Close aria-label="Close navigation"><X /></Dialog.Close></div>
          {links}{user}
        </Dialog.Content>
      </Dialog.Portal>
      <div className="portal-main">
        <header>
          <Dialog.Trigger className="portal-menu" type="button" aria-label="Open navigation"><Menu /></Dialog.Trigger>
          <div className="portal-titlebar"><small>{portalPath === "/account" ? "My account" : "Store admin"}</small><h1 ref={heading} tabIndex={-1}>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
          <div className="portal-tools">
            <label><Search /><input value={search} onChange={event => { setSearch(event.target.value); setSearchMessage(""); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); navigateFromSearch(); } }} placeholder="Find a section…" aria-label="Find a portal section" aria-describedby={searchMessage ? searchMessageId : undefined} /></label>
            {searchMessage && <div className="portal-search-message" id={searchMessageId} role="status">{searchMessage}</div>}
            <Link to="/" title="View store" aria-label="View store"><ShoppingBag aria-hidden="true" /><span>View store</span></Link>
          </div>
        </header>
        <main data-admin-section={portalPath === "/admin" ? active : undefined}>{children}</main>
      </div>
    </div>
  </Dialog.Root>;
}
