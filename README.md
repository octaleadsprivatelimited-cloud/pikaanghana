# pikaanghana — Women's Clothing

Independent client storefront for **pikaanghana**, with domain **pikaanghana.com** and support email **support@pikaanghana.com**. This repository contains only the pikaanghana clothing storefront and its commerce backend, with dedicated local secrets, a MySQL database, Docker volumes, uploads, cookies and browser-storage keys. The code is connected to [the dedicated pikaanghana GitHub repository](https://github.com/octaleadsprivatelimited-cloud/pikaanghana) on `codex/pikaanghana`. Local MySQL setup is automated; live integration accounts must be supplied before launch.

## Stack and features

The active Vercel deployment is a temporary frontend-only preview at [pikaanghana.vercel.app](https://pikaanghana.vercel.app). It displays the eight bundled sample garments, with search, product options, a device-local bag and wishlist. Ordering, payments, sign-in, account changes and order tracking are unavailable until the backend is connected. This preview needs no MySQL or backend environment variables. See [VERCEL.md](./VERCEL.md) for the active profile and the future full commerce configuration.

React 19, TypeScript, Vite with Nitro server rendering, TanStack Router/Query, Tailwind, Node.js 24, Express, Prisma, MySQL 8.4 and Redis. TanStack Start and its server-function endpoints have been removed. Includes responsive storefront, collection/search/price filtering, size and colour variants, per-variant inventory, wishlist, bag, checkout, coupons for all or selected products, orders, invoices, tracking, customer support, customer accounts and the full admin workspace. Existing Cashfree, Shiprocket, email and consent-based GA4/Clarity/advertising integration capabilities are preserved. Customer reviews are disabled.

## Run locally

Requirements: Node.js 24, pnpm and Docker. Backend setup creates a private, ignored `.env` with unique development secrets when one does not exist. Existing settings and edited products are preserved. The setup command only accepts the local pikaanghana database on port 3312.

```sh
pnpm install --frozen-lockfile
pnpm setup:backend
# Terminal 1
pnpm dev:api
# Terminal 2
pnpm dev
```

Preview: http://localhost:5190 · API: http://localhost:4020 · MySQL: localhost:3312 · Redis: localhost:6392. Docker project and database: `pikaanghana`. Nitro proxies same-origin browser API requests to the local API; server rendering reads the separate API port.

After dependencies are installed, double-click `START-WEBSITE.command` to start this client, or `OPEN-WEBSITE.command` to open the existing preview. Seeding is repeatable and does not overwrite edited products.

Local development runs the full MySQL-backed application, independently of the temporary Vercel preview. Guest cash-on-delivery checkout and contact-verified order tracking can be tested locally with the development delivery provider. Development startup does not run the production notification worker.

Firebase setup is deferred. Customer and administrator sign-in remain disabled until its configuration is supplied; account and admin APIs retain their authentication and permission checks. Authentication and protected commerce workflows are exercised with isolated identity fixtures in the automated tests.

Newsletter signup records explicit consent in MySQL and provides a private, paginated subscriber workspace under Admin → Marketing → Newsletter. Repeat signup preserves the original consent record. Recording a subscription does not send an email.

## Brand and catalogue

The new storefront has kurtas and sets, sarees, dresses and co-ords. Eight sample styles use size/colour combinations, illustrative INR prices, stock, fabrics, measurements and tax rates. Product illustrations and AI-generated editorial imagery are design previews, not supplied client product photography. Confirm all commercial and product details before launch. `Catalog purpose: Sample` excludes these styles from sitemap and merchant feeds.

The supplied domain is retained for the future store. The temporary Vercel build uses pikaanghana.vercel.app for metadata and does not change pikaanghana.com DNS. Support links use the supplied address, but transactional mail remains disconnected.

## Client setup before launch

- Add the client's final logo, product photos, business/legal/GST details, measurements, prices, stock and delivery rules. Confirm the apparel policy templates and final tax treatment.
- Google sign-in is intentionally disconnected. Configure this client's FIREBASE_PROJECT_ID, FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN and FIREBASE_APP_ID. Set STORE_ADMIN_EMAIL to the client's verified admin Google account. The support address does not automatically receive admin access. There is no bypass login.
- Configure this client's Cashfree, shipping, email and analytics accounts. No other client's credentials, orders, customers, tracking IDs or Google verification tags were copied. Production checkout retains the shipping/payment readiness checks.
- Before enabling full commerce, set APP_URL=https://pikaanghana.com, VITE_PUBLIC_SITE_URL=https://pikaanghana.com, the exact HTTPS CORS_ORIGINS and PUBLIC_UPLOAD_BASE_URL, a dedicated hosted MySQL database, durable uploads and fresh production secrets. The included `.env` is for local development only.
- CI runs verification. Vercel separately watches the connected repository's `codex/pikaanghana` branch and deploys pushes automatically.

## Verification

```sh
pnpm lint
pnpm exec tsc --noEmit
pnpm --dir commerce-api test:db
pnpm build:api
pnpm test:dev
pnpm build:hostinger
node --env-file=.env scripts/check-public-secrets.mjs
node scripts/smoke-built-storefront.mjs
node scripts/smoke-hostinger-startup.mjs
```

For the temporary frontend deployment, run `pnpm build:vercel` followed by `node scripts/smoke-frontend-preview.mjs` and follow [VERCEL.md](./VERCEL.md). `pnpm build` defaults to this preview. Hostinger remains an explicit full commerce alternative using `pnpm build:hostinger`.

After activating the future full commerce configuration, `pnpm dev:services` tests both services through Vercel's local gateway at http://127.0.0.1:5210/.

See CLIENT-SETUP.md and IMAGE-ASSETS.md for isolation and imagery details.

The optional Docker API (`docker compose up -d --build api`) applies committed MySQL migrations at startup and stores admin uploads in the dedicated `pikaanghana_uploads` volume. Run local setup first to initialize the sample clothing catalog.
