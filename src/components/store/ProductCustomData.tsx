import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";

type Group = { key: string; label: string; entries: { key: string; label: string; value: string | number | boolean }[] };

export function ProductCustomData({ slug }: { slug: string }) {
  const [groups, setGroups] = useState<Group[]>([]);
  useEffect(() => {
    if (!localCampaignHost()) return;
    const request = new AbortController();
    void commerceApi<Group[]>(`/api/v1/storefront/custom-data/products/${encodeURIComponent(slug)}`, { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setGroups(result); }).catch(() => undefined);
    return () => request.abort();
  }, [slug]);

  return groups.map(group => group.entries.length > 0 && <section key={group.key} className="product-note">
    <h3>{group.label}</h3>
    <dl>{group.entries.map(entry => <div key={entry.key}><dt>{entry.label}</dt>
      <dd>{typeof entry.value === "boolean" ? entry.value ? "Yes" : "No" : entry.value}</dd></div>)}</dl>
  </section>);
}
