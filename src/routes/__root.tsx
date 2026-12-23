import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  useLocation,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { StorefrontProvider, useHasStorefrontProvider } from "../lib/storefront-config";
import { loadStorefront } from "../lib/storefront-loader";
import { PromotionsProvider } from "../lib/promotions";
import { MobileAppNav } from "../components/store/MobileAppNav";
import { AnalyticsConsent } from "../components/store/AnalyticsConsent";
import { StoreNotFound } from "../components/store/StoreNotFound";
import { StorePage } from "../components/store/StoreHeader";
import { ArrowRight } from "lucide-react";
import { storefrontPreview } from "../lib/storefront-preview";
import { StoreNotifications } from "../components/store/StoreNotifications";
import { loadStoreTheme, StoreThemeProvider } from "../lib/store-theme";
import { useLocalCampaignTracking } from "../lib/local-campaign-tracking";

import appCss from "../styles.css?url";
import fixesCss from "../feature-fixes.css?url";
import portalFixCss from "../portal-nav-fix.css?url";
import commerceGrowthCss from "../commerce-growth.css?url";
import authGrowthCss from "../auth-growth.css?url";
import uploadCss from "../upload.css?url";
import customerOperationsCss from "../customer-operations.css?url";
import mobileCommerceCss from "../mobile-commerce.css?url";
import productDetailCss from "../product-detail.css?url";
import analyticsConsentCss from "../analytics-consent.css?url";
import brandingCss from "../branding-settings.css?url";
import homeDeliveryCss from "../home-delivery.css?url";
import editorialThemeCss from "../editorial-theme.css?url";
import homeProductsCss from "../home-products.css?url";
import notFoundCss from "../not-found.css?url";
import storeThemeCss from "../components/store/store-theme.css?url";
import primaryButtonsCss from "../primary-buttons.css?url";
import dashboardCss from "../components/portal/dashboard.css?url";
import adminPublishingCss from "../components/portal/admin-publishing.css?url";
import customerDashboardCss from "../components/portal/customer-dashboard.css?url";

function NotFoundComponent() {
  const hasProvider = useHasStorefrontProvider();
  return hasProvider ? <StoreNotFound /> : <StorefrontProvider><StoreNotFound /><AnalyticsConsent /></StorefrontProvider>;
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();

  return (
    <main className="store-route-error">
      <div>
        <a href="/" className="route-error-brand">pikaanghana</a>
        <h1>
          This page didn't load
        </h1>
        <p>
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="route-error-actions">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
          >
            Try again
          </button>
          <a
            href="/"
          >
            Go home
          </a>
        </div>
      </div>
    </main>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient; hostname?: string; clientEntry?: string; nonce?: string }>()({
  loader: async ({ context }) => {
    const [config, theme] = await Promise.all([loadStorefront(context.hostname), loadStoreTheme()]);
    return { config, theme };
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { name: "author", content: "pikaanghana" },
      ...(storefrontPreview ? [{ name: "robots", content: "noindex, nofollow" }] : []),
      { name: "theme-color", content: "#1C0710" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      {
        name: "apple-mobile-web-app-status-bar-style",
        content: "black-translucent",
      },
      { name: "apple-mobile-web-app-title", content: "pikaanghana" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "stylesheet", href: fixesCss },
      { rel: "stylesheet", href: portalFixCss },
      { rel: "stylesheet", href: commerceGrowthCss },
      { rel: "stylesheet", href: authGrowthCss },
      { rel: "stylesheet", href: uploadCss },
      { rel: "stylesheet", href: customerOperationsCss },
      { rel: "stylesheet", href: mobileCommerceCss },
      { rel: "stylesheet", href: analyticsConsentCss },
      { rel: "stylesheet", href: productDetailCss },
      { rel: "stylesheet", href: brandingCss },
      { rel: "stylesheet", href: homeDeliveryCss },
      { rel: "stylesheet", href: editorialThemeCss },
      { rel: "stylesheet", href: homeProductsCss },
      { rel: "stylesheet", href: notFoundCss },
      { rel: "stylesheet", href: storeThemeCss },
      { rel: "stylesheet", href: dashboardCss },
      { rel: "stylesheet", href: adminPublishingCss },
      { rel: "stylesheet", href: customerDashboardCss },
      { rel: "stylesheet", href: primaryButtonsCss },
      { rel: "icon", href: import.meta.env.DEV || storefrontPreview ? "/favicon.svg" : "/api/v1/storefront/favicon" },
      { rel: "apple-touch-icon", href: import.meta.env.DEV || storefrontPreview ? "/favicon.svg" : "/api/v1/storefront/favicon" },
      { rel: "manifest", href: import.meta.env.DEV || storefrontPreview ? "/site.webmanifest" : "/api/v1/storefront/manifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  const { nonce, clientEntry } = useRouter().options.context;
  return (
    <html lang="en-IN">
      <head>
        <HeadContent />
      </head>
      <body data-clarity-mask="true">
        {children}
        <Scripts />
        {clientEntry && <script type="module" src={clientEntry} nonce={nonce} data-pika-client="true" suppressHydrationWarning />}
      </body>
    </html>
  );
}

function RootComponent() {
  const pathname = useLocation({ select: location => location.pathname });
  const search = useLocation({ select: location => location.searchStr });
  const previewAccountPage = storefrontPreview && /^\/(checkout|login|account|admin|track|transaction)(\/|$)/.test(pathname);
  const { queryClient } = Route.useRouteContext();
  const { config, theme } = Route.useLoaderData();
  useLocalCampaignTracking(pathname, search, Boolean(config?.analyticsPromptEnabled));

  return (
    <QueryClientProvider client={queryClient}>
      <StorefrontProvider initialConfig={config}>
        <StoreThemeProvider initial={theme}>
        <PromotionsProvider>
          <StoreNotifications />
          {storefrontPreview && <div className="storefront-preview-notice" role="status">Website preview · Ordering opens soon</div>}
          {previewAccountPage ? <StorePage><main className="confirmation"><div>
            <p className="eyebrow">pikaanghana preview</p>
            <h1>{pathname === "/checkout" ? "Ordering opens soon." : "Accounts and orders open soon."}</h1>
            <p>Explore our sample collection and save your favourites in your bag. Ordering, sign-in and order tracking will be available when the store opens.</p>
            <Link to="/shop">Explore the collection <ArrowRight /></Link>
          </div></main></StorePage> : <Outlet />}
          <MobileAppNav />
          <AnalyticsConsent />
        </PromotionsProvider>
        </StoreThemeProvider>
      </StorefrontProvider>
    </QueryClientProvider>
  );
}
