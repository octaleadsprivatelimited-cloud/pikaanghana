import { ChevronDown } from "lucide-react";
import type { ThemeLinkGroup, ThemeMenu } from "../../../commerce-api/src/store-theme-contract";

export function ThemeMenuLinks({ items, onNavigate, compact = false }: { items: ThemeMenu[]; onNavigate?: () => void; compact?: boolean }) {
  return <>{items.map((item, index) => item.groups.length > 0
    ? <details className={`theme-menu${compact ? " theme-menu-mobile" : ""}`} key={index} onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus();
      }
    }} onBlur={event => {
      if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}>
      <summary>{item.label}<ChevronDown aria-hidden="true" size={14} /></summary>
      <div className={`theme-menu-panel${item.groups.length > 1 ? " theme-mega-menu" : ""}`}>
        <a href={item.href} onClick={onNavigate}>View {item.label}</a>
        <div className="theme-menu-columns">{item.groups.map((group, groupIndex) => <div key={groupIndex}>
          <strong>{group.title}</strong>
          {group.links.map((link, linkIndex) => <a key={linkIndex} href={link.href} onClick={onNavigate}>{link.label}</a>)}
        </div>)}</div>
      </div>
    </details>
    : <a key={index} href={item.href} onClick={onNavigate}>{item.label}</a>)}</>;
}

export function ThemeFooterLinks({ groups, renderGroup }: { groups: ThemeLinkGroup[]; renderGroup: (title: string, children: React.ReactNode) => React.ReactNode }) {
  return <>{groups.map((group, index) => <div className="theme-footer-group" key={index}>{renderGroup(group.title,
    group.links.map((link, linkIndex) => <a key={linkIndex} href={link.href}>{link.label}</a>))}</div>)}</>;
}
