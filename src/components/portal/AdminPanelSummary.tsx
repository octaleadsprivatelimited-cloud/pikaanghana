import { BadgePercent, Crown, Gift, HandCoins, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

const icons = { approvals: ShieldCheck, offers: BadgePercent, membership: Crown, rewards: Gift, affiliates: HandCoins };

export function AdminPanelSummary({ kind, children, hint }: {
  kind: keyof typeof icons;
  children: ReactNode;
  hint: string;
}) {
  const Icon = icons[kind];
  return <summary className="admin-panel-summary">
    <Icon aria-hidden="true" />
    <span>{children}<small>{hint}</small></span>
  </summary>;
}
