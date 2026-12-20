# pikaanghana — Women's Clothing

Independent client storefront for **pikaanghana**, with domain **pikaanghana.com** and support email **support@pikaanghana.com**. This repository contains only the pikaanghana clothing storefront and its commerce backend, with dedicated local secrets, a MySQL database, Docker volumes, uploads, cookies and browser-storage keys. The code is connected to [the dedicated pikaanghana GitHub repository](https://github.com/octaleadsprivatelimited-cloud/pikaanghana) on `codex/pikaanghana`. Local MySQL setup is automated; live integration accounts must be supplied before launch.

## Stack and features

**Hostinger is the deployment target.** `pnpm build` prepares the full storefront and commerce API; `pnpm start` runs them together in production through `hostinger.mjs`. Preparation is local only: no website has been uploaded, overwritten or connected to the domain in this pass. See [HOSTINGER.md](./HOSTINGER.md) for the build settings, persistent storage and production environment requirements.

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

Provider integration is deferred. Google and mobile OTP login, explicit account linking and fresh identity verification are prepared in source; they stay unavailable until this store's Firebase configuration and method flags are supplied. Administrator access still requires the designated verified Google identity. Authentication and protected workflows use isolated fixtures in local tests. See [AUTH-AND-EMAIL.md](./AUTH-AND-EMAIL.md).

Newsletter signup records explicit consent in MySQL. Authorized staff can search, remove, and export matching consent records under Admin → Marketing → Newsletter. Repeat signup preserves the original consent record.

Eighteen HTML/plain-text email templates cover account, order, payment, return, refund and support updates, with private sample previews under Admin → Integrations → Communication. Committed order, return, refund and customer-facing support events queue their own messages for the configured email worker. See [AUTH-AND-EMAIL.md](./AUTH-AND-EMAIL.md) for which events are connected.

## Customer and administrator workflows

See [checklist workflows](./docs/checklist-workflows.md) for managed pages, CSV tools, profile and data export, and Buy again. The [implementation matrix](./FEATURE-IMPLEMENTATION-MATRIX.md) tracks all workbook requirements against the current code.

Customer orders, invoices, wishlist, addresses, returns and support use authenticated APIs. Customers can see a shipment timeline from their account or verify their checkout contact in guest tracking. Eligible orders open their own return form. Admin → Shipping shows a packed-order dispatch queue and shipment progress. Completed partial returns leave the remaining purchased quantities available for a later return.

For a received COD return, authorized staff can record an external reimbursement **already completed** using its amount, reference, reason and confirmation. This creates an audited, retry-safe record rather than moving money or inventing a gateway payment. Reimbursement limits use the returned merchandise and GST less the allocated discount; delivery charges are excluded. Customer order/return summaries show the amount without exposing private staff notes or references.

A received COD return with nothing due can instead be explicitly completed with a reason and confirmation. Its status becomes `COMPLETED`, with a separate nonmonetary audit record and no payment or reimbursement entry. This also releases the remaining purchased quantities for a later return request.

Admin → Marketing manages coupons, scheduled announcements, banners and popups. Campaigns can target new or returning visitors. The bag, quote and checkout check coupon eligibility. Checkout validates the delivery charge, free-delivery threshold, COD availability and online-payment incentive against current server settings.

The mobile account/admin menu traps focus and supports Escape. Unknown pages and admin sections return HTTP 404 with a responsive shop search and recovery links. Page branding shows the centered store name without the default P badge; the browser favicon remains separate.

## Product and branding image storage

Local development uses `MEDIA_STORAGE_PROVIDER=local` with `UPLOAD_DIR` and `PUBLIC_UPLOAD_BASE_URL`. Product uploads are converted to WebP with a thumbnail; logo and favicon uploads are converted to PNG. Authentication, permissions, image-content validation and upload limits apply before publication.

For future hosting without a persistent disk, select `MEDIA_STORAGE_PROVIDER=s3` and configure this store's `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_REGION` and `S3_KEY_PREFIX`. Region defaults to `us-east-1` and prefix to `pikaanghana`; supply your provider's signing region. Short-lived credentials can also use `S3_SESSION_TOKEN`. `PUBLIC_UPLOAD_BASE_URL` must be the public image/CDN URL **of that prefix**: for example, `https://cdn.example.com/pikaanghana` serves objects named `pikaanghana/<generated-filename>`. Keep credentials in server settings, never in a `VITE_*` variable. The adapter does not provision a bucket, change its access permissions or migrate previous uploads.

Admin product and branding editors show storage configuration status. Configuration status does not prove provider connectivity; actual uploads still require working credentials and a publicly readable image/CDN URL. Production Vercel functions reject local-disk uploads because their filesystem is temporary.

Replacing a logo or removing a product image detaches its reference and retains the stored file. This protects images shared by products, campaigns and concurrent edits. Automatic deletion of previously published files is deliberately absent; a separate reference-aware cleanup process is required to reclaim them. Failed new uploads can discard their own unpublished files. Product saves retain acknowledged IDs and successfully uploaded images, while failed images remain queued for retry.

## Brand and catalogue

The new storefront has kurtas and sets, sarees, dresses and co-ords. Eight sample styles use size/colour combinations, illustrative INR prices, stock, fabrics, measurements and tax rates. Product illustrations and AI-generated editorial imagery are design previews, not supplied client product photography. Confirm all commercial and product details before launch. `Catalog purpose: Sample` excludes these styles from sitemap and merchant feeds.

The Hostinger build uses pikaanghana.com for public metadata. DNS and the existing hosted preview remain unchanged until a future deployment. Support links use the supplied address, but transactional mail remains disconnected.

## Client setup before launch

- Add the client's final logo, product photos, business/legal/GST details, measurements, prices, stock and delivery rules. Confirm the apparel policy templates and final tax treatment.
- Google sign-in is intentionally disconnected. Configure this client's FIREBASE_PROJECT_ID, FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN and FIREBASE_APP_ID. Set STORE_ADMIN_EMAIL to the client's verified admin Google account. The support address does not automatically receive admin access. There is no bypass login.
- Configure this client's Cashfree, shipping, email and analytics accounts. No other client's credentials, orders, customers, tracking IDs or Google verification tags were copied. Production checkout retains the shipping/payment readiness checks.
- Before enabling full commerce, set APP_URL=https://pikaanghana.com, VITE_PUBLIC_SITE_URL=https://pikaanghana.com, the exact HTTPS CORS_ORIGINS and PUBLIC_UPLOAD_BASE_URL, a dedicated hosted MySQL database, durable uploads and fresh production secrets. The included `.env` is for local development only.
- CI verifies the Hostinger build without publishing it. The repository's retained Vercel configurations set `git.deploymentEnabled=false`; that setting will take effect there only after a future push. This local update does not disconnect, delete or redeploy the existing Vercel project.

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

`pnpm build` and `pnpm build:hostinger` both prepare the Hostinger application. For the launch configuration and checks, follow [HOSTINGER.md](./HOSTINGER.md). Explicit Vercel commands remain as legacy compatibility tools in [VERCEL.md](./VERCEL.md); they are not part of the default build or CI.

For normal local work, use `pnpm dev` with `pnpm dev:api`. The optional `pnpm dev:services` command belongs to the legacy Vercel gateway and is not needed for Hostinger.

See CLIENT-SETUP.md and IMAGE-ASSETS.md for isolation and imagery details.

The optional Docker API (`docker compose up -d --build api`) applies committed MySQL migrations at startup and stores admin uploads in the dedicated `pikaanghana_uploads` volume. Run local setup first to initialize the sample clothing catalog.
