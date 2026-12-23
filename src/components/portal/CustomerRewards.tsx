import { AdminPanelSummary } from "./AdminPanelSummary";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import { money } from "@/data/commerce";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { localMembershipChanged } from "./LocalMembership";
import "./admin-commerce-evidence.css";

type RewardPolicy = { enabled: boolean; spendPerPointMinor: number; pointValueMinor: number; referralPoints: number; matureDays: number; minimumRedemption: number };
type Config = { revision: number; policy: RewardPolicy };
type AccountRewards = { member: { code: string } | null; claimedAt: string | null; purchase: number; referral: number; redeemed: number; balance: number;
  history: Array<{ id: string; points: number; valueMinor: number; card: { suffix: string } }>; enabled: boolean; valuePerPoint: number; minimum: number };
const accountPath = "/api/v1/account/rewards";
const adminPath = "/api/v1/admin/rewards";
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";

export function AccountRewardsPanel() {
  const [data, setData] = useState<AccountRewards>();
  const [busy, setBusy] = useState("");
  const [referral, setReferral] = useState("");
  const [local, setLocal] = useState(false);
  const attempt = useRef<{ key: string; points: number } | undefined>(undefined);
  useEffect(() => {
    if (!localCampaignHost()) return;
    setLocal(true);
    try { setReferral(sessionStorage.getItem("pikaanghana-referral") || ""); } catch { /* The code can also be entered manually. */ }
  }, []);
  const load = useCallback(async () => { setData(await commerceApi<AccountRewards>(accountPath)); }, []);
  useEffect(() => {
    if (!local) return;
    const refresh = () => { void load().catch(() => {}); };
    refresh();
    window.addEventListener(localMembershipChanged, refresh);
    return () => window.removeEventListener(localMembershipChanged, refresh);
  }, [load, local]);
  const mutate = async (action: string, body?: unknown) => {
    if (busy) return;
    setBusy(action);
    try {
      await commerceApi(`${accountPath}/${action}`, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (action === "referral") {
        try { sessionStorage.removeItem("pikaanghana-referral"); } catch { /* Access is optional. */ }
        setReferral("");
      }
      if (action === "redeem") {
        attempt.current = undefined;
        window.dispatchEvent(new Event("pikaanghana:gift-cards-updated"));
      }
      await load();
      toast.success(action === "redeem" ? "Gift card added to your balance" : action === "refresh" ? "Rewards updated" : action === "referral" ? "Referral applied" : "Rewards program joined");
    } catch (error) { toast.error(errorMessage(error)); } finally { setBusy(""); }
  };
  if (!data || (!data.enabled && !data.member)) return null;
  const link = data.member ? `${window.location.origin}/shop?ref=${data.member.code}` : "";
  return <section className="panel admin-commerce-evidence">
    <h2>Store rewards</h2>
    {data.member ? <>
      <p><strong>{Math.max(0, data.balance)} points</strong> to redeem · {data.purchase} purchase points · {data.referral} referral points</p>
      {data.balance < 0 && <p>Returned purchases reduced your balance. Future points will first cover the adjustment.</p>}
      <label>Your referral link<input value={link} readOnly onFocus={event => event.target.select()} /></label>
      <button className="secondary" disabled={!data.enabled || !!busy} onClick={() => void mutate("refresh")}>Check purchases and referrals</button>
      <form onSubmit={event => {
        event.preventDefault();
        const points = Number(new FormData(event.currentTarget).get("points"));
        if (attempt.current?.points !== points) attempt.current = { points, key: crypto.randomUUID() };
        void mutate("redeem", { points, requestKey: attempt.current.key });
      }}>
        <label>Points to convert to a gift card<input name="points" type="number" min={data.minimum} max={Math.max(data.minimum, Math.min(data.balance, 10000))} required /></label>
        <small>{money(data.valuePerPoint / 100)} per point.</small>
        <button className="secondary" disabled={!data.enabled || data.balance < data.minimum || !!busy}>Convert points</button>
      </form>
      {data.history.length > 0 && <ul>{data.history.map(row => <li key={row.id}>{row.points} points → {money(row.valueMinor / 100)} · card ending {row.card.suffix}</li>)}</ul>}
    </> : <button className="primary" disabled={!!busy} onClick={() => void mutate("enroll")}>Join store rewards</button>}
    {data.enabled && !data.claimedAt && <form onSubmit={event => { event.preventDefault(); void mutate("referral", { code: referral }); }}>
      <label>Referral code<input value={referral} onChange={event => setReferral(event.target.value)} autoComplete="off" maxLength={22} required /></label>
      <button className="secondary" disabled={!!busy}>Apply before first order</button>
    </form>}
  </section>;
}

const policyFields = [
  ["spendPerPointMinor", "Merchandise spend per point (paise)", 100, 1000000], ["pointValueMinor", "Gift card value per point (paise)", 1, 10000],
  ["referralPoints", "Points per eligible referral", 0, 10000], ["matureDays", "Minimum days after delivery", 1, 365], ["minimumRedemption", "Minimum points to redeem", 1, 10000],
] as const;
export function AdminRewardsPanel() {
  const [config, setConfig] = useState<Config>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (localCampaignHost()) void commerceApi<Config>(adminPath).then(setConfig).catch(() => {});
  }, []);
  if (!config) return null;
  return <details className="panel admin-commerce-evidence admin-rewards"><AdminPanelSummary kind="rewards" hint="Set how customers earn and redeem points.">Store rewards settings</AdminPanelSummary>
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true);
      try {
        setConfig(await commerceApi<Config>(adminPath, { method: "PUT", body: JSON.stringify(config) }));
        toast.success("Rewards settings saved");
      } catch (error) { toast.error(errorMessage(error)); } finally { setBusy(false); }
    }}>
      <label><input type="checkbox" checked={config.policy.enabled} onChange={event => setConfig({ ...config, policy: { ...config.policy, enabled: event.target.checked } })} /> Enable the local rewards program</label>
      {policyFields.map(([field, label, min, max]) => <label key={field}>{label}<input value={config.policy[field]} min={min} max={max} type="number" required onChange={event => setConfig({ ...config, policy: { ...config.policy, [field]: Number(event.target.value) } })} /></label>)}
      <button className="primary" disabled={busy}>Save rewards settings</button>
    </form>
  </details>;
}
