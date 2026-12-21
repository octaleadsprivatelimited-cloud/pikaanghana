import { useEffect, useState, useSyncExternalStore } from "react";
import { commerceApi } from "./commerce-api";
import { localJournalAvailable } from "./content-page";
import { useStorefrontConfig } from "./storefront-config";
import { useActiveMarket } from "./local-markets";
import { storefrontLanguages, translationPublicPath, type StorefrontLanguage, type TranslationCopy, type TranslationKind } from "../../commerce-api/src/local-translation-contract";

const storageKey = "pikaanghana_store_language";
const changed = "pikaanghana:store-language";
export function chooseStorefrontLanguage(language: StorefrontLanguage) {
  try { localStorage.setItem(storageKey, language); } catch { /* Browser preferences are optional. */ }
  window.dispatchEvent(new CustomEvent(changed, { detail: language }));
}
let fallback: StorefrontLanguage | undefined;
function observe(listener: () => void) {
  const notify = (event: Event) => {
    if (event instanceof CustomEvent) fallback = event.detail as StorefrontLanguage;
    listener();
  };
  window.addEventListener(changed, notify);
  window.addEventListener("storage", notify);
  return () => { window.removeEventListener(changed, notify); window.removeEventListener("storage", notify); };
}
function current(defaultLanguage: StorefrontLanguage): StorefrontLanguage {
  if (!localJournalAvailable()) return "en";
  try {
    const value = localStorage.getItem(storageKey);
    return value && Object.hasOwn(storefrontLanguages, value) ? value as StorefrontLanguage : fallback ?? defaultLanguage;
  } catch { return fallback ?? defaultLanguage; }
}
export function useStorefrontLanguage() {
  const { defaultLanguage = "en" } = useStorefrontConfig();
  const market = useActiveMarket();
  const language = useSyncExternalStore(observe, () => current(defaultLanguage), (): StorefrontLanguage => "en");
  return market?.language ?? language;
}
export function useStorefrontTranslation(kind: TranslationKind, key?: string) {
  const language = useStorefrontLanguage(), lookup = key && language !== "en" ? `${kind}/${encodeURIComponent(key)}/${language}` : "";
  const [record, setRecord] = useState<{ lookup: string; copy: TranslationCopy | null }>();
  useEffect(() => {
    if (!lookup) return;
    const controller = new AbortController();
    void commerceApi<TranslationCopy | null>(`${translationPublicPath}/${lookup}`, { signal: controller.signal }).then(copy => {
      if (!controller.signal.aborted) setRecord({ lookup, copy });
    }).catch(() => {});
    return () => controller.abort();
  }, [lookup]);
  const copy = record?.lookup === lookup ? record.copy : null;
  return { copy, lang: copy ? language : undefined };
}
