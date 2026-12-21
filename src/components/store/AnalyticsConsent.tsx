import { useEffect, useRef, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { browserPrivacyOptOut, initializeAnalytics, prepareAnalyticsNavigation, readAnalyticsConsent, saveAnalyticsConsent, syncAnalyticsPage } from "../../lib/analytics";
import { useStorefrontConfig } from "../../lib/storefront-config";
import { canShowOfferOnPath } from "../../lib/promotion-visibility";

export function AnalyticsConsent() {
  const router = useRouter();
  const { analyticsPromptEnabled } = useStorefrontConfig();
  const pathname = useRouterState({ select: state => state.location.pathname });
  const dialog = useRef<HTMLDialogElement>(null);
  const restoreFocus = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [visible, setVisible] = useState(false);
  const [manuallyOpened, setManuallyOpened] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [advertising, setAdvertising] = useState(false);
  const [privacySignal, setPrivacySignal] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const loadChoices = () => {
      const choice = readAnalyticsConsent();
      setAnalytics(choice?.analytics || false);
      setAdvertising(choice?.advertising || false);
      setPrivacySignal(browserPrivacyOptOut());
    };
    loadChoices();
    const open = (event: Event) => {
      const trigger = (event as CustomEvent<unknown>).detail;
      const active = trigger instanceof HTMLElement ? trigger : document.activeElement;
      restoreFocus.current = active instanceof HTMLElement ? active : null;
      loadChoices();
      setError("");
      setManuallyOpened(true);
      setVisible(true);
    };
    window.addEventListener("pikaanghana:analytics-preferences", open);
    void initializeAnalytics();
    const unsubscribe = router.subscribe("onBeforeNavigate", event => prepareAnalyticsNavigation(event.toLocation.href));
    return () => { unsubscribe(); window.removeEventListener("pikaanghana:analytics-preferences", open); };
  }, [router]);

  useEffect(() => {
    if (!manuallyOpened) setVisible(!dismissed && analyticsPromptEnabled && canShowOfferOnPath(pathname) && !readAnalyticsConsent());
  }, [analyticsPromptEnabled, manuallyOpened, pathname, dismissed]);

  useEffect(() => {
    const element = dialog.current;
    if (!element || !visible) return;
    if (!element.open) element.showModal();
    heading.current?.focus();
    return () => {
      if (element.open) element.close();
      const trigger = restoreFocus.current;
      if (trigger?.isConnected) trigger.focus();
      restoreFocus.current = null;
    };
  }, [visible]);
  useEffect(() => { syncAnalyticsPage(); }, [pathname]);

  function close() {
    setVisible(false);
    setDismissed(true);
    setManuallyOpened(false);
    setError("");
  }
  function save(choice: { analytics: boolean; advertising: boolean }) {
    if (saveAnalyticsConsent(choice)) close();
    else setError("Your browser could not save this choice. Optional tracking remains off.");
  }
  return <dialog ref={dialog} className="analytics-consent" aria-labelledby="privacy-dialog-title" aria-describedby="privacy-dialog-description"
    data-clarity-mask="true" onCancel={event => { event.preventDefault(); close(); }}>
    <div className="analytics-consent-heading">
      <h2 ref={heading} tabIndex={-1} id="privacy-dialog-title">Your privacy choices</h2>
      <button type="button" className="analytics-consent-close" aria-label="Close privacy preferences" onClick={close}>×</button>
    </div>
    <p id="privacy-dialog-description">Essential storage keeps sign-in and your basket working. With your permission, we use Google Analytics, Google Tag Manager and Microsoft Clarity to understand shopping, and Meta Pixel to measure advertising. Optional tools stay off until you choose.</p>
    {privacySignal && <p role="status">Your browser’s Global Privacy Control is on. Optional tracking is off.</p>}
    <fieldset className="analytics-consent-options" disabled={privacySignal}>
      <legend className="sr-only">Optional tracking</legend>
      <label><input type="checkbox" checked={analytics} onChange={event => setAnalytics(event.target.checked)} /><span><strong>Analytics</strong><small>Shopping events and masked storefront recordings. Account and checkout recordings are excluded.</small></span></label>
      <label><input type="checkbox" checked={advertising} onChange={event => setAdvertising(event.target.checked)} /><span><strong>Advertising</strong><small>Meta Pixel measures product views, cart activity and purchases for advertising.</small></span></label>
    </fieldset>
    <p className="analytics-consent-note">Change this anytime through Cookie preferences in the footer. Turning off an active tool reloads this page. <a href="/privacy">Read our privacy policy</a>.</p>
    {error && <p role="alert">{error}</p>}
    <div className="analytics-consent-actions">
      <button type="button" onClick={() => save({ analytics: false, advertising: false })}>Essential only</button>
      {!privacySignal && <><button type="button" onClick={() => save({ analytics, advertising })}>Save choices</button>
        <button type="button" onClick={() => save({ analytics: true, advertising: true })}>Accept all</button></>}
    </div>
  </dialog>;
}
