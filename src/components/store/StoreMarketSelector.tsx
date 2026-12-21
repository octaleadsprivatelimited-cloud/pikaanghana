import { selectLocalMarket, useActiveMarket, useLocalMarkets, useMarketPreview, useMarketRefresh } from "@/lib/local-markets";
import { useEffect } from "react";
import { useRouter } from "@tanstack/react-router";
import { localMarketChanged, marketCountries } from "../../../commerce-api/src/local-market-contract";
import "./storefront-language.css";

export function StoreMarketSelector() {
  const markets = useLocalMarkets(), active = useActiveMarket();
  const preview = useMarketPreview();
  const router = useRouter();
  const switchingEnabled = Boolean(markets.length && !preview);
  useMarketRefresh();
  useEffect(() => {
    if (!switchingEnabled) return;
    const update = () => { void router.invalidate(); };
    window.addEventListener(localMarketChanged, update);
    return () => window.removeEventListener(localMarketChanged, update);
  }, [router, switchingEnabled]);
  if (!markets.length) return null;
  return <label className="storefront-language">
    Shopping market
    <select value={active?.country || ""} disabled={Boolean(preview)} onChange={event => selectLocalMarket(event.target.value)}>
      <option value="">Store defaults</option>
      {markets.map(market => <option key={market.country} value={market.country}>{market.name} · {marketCountries[market.country]}</option>)}
    </select>
    <small>{preview ? "Country storefront preview. Use the primary store to place an order." : "Sets the browse catalog, language and display prices. Checkout uses India availability and INR."}</small>
  </label>;
}
