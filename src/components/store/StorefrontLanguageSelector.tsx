import { useRouter } from "@tanstack/react-router";
import { localJournalAvailable } from "@/lib/content-page";
import { chooseStorefrontLanguage, useStorefrontLanguage } from "@/lib/storefront-language";
import { useActiveMarket } from "@/lib/local-markets";
import { storefrontLanguages, type StorefrontLanguage } from "../../../commerce-api/src/local-translation-contract";
import "./storefront-language.css";

export function StorefrontLanguageSelector() {
  const { hostname } = useRouter().options.context;
  const active = useStorefrontLanguage();
  const market = useActiveMarket();
  if (!localJournalAvailable(hostname)) return null;
  return <label className="storefront-language">
    Product and page language
    <select value={active} disabled={Boolean(market)} onChange={event => chooseStorefrontLanguage(event.target.value as StorefrontLanguage)}>
      {Object.entries(storefrontLanguages).map(([key, label]) => <option key={key} value={key} lang={key}>{label}</option>)}
    </select>
  </label>;
}
