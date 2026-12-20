# Legacy Vercel configuration

**Hostinger is the selected deployment target.** Follow [HOSTINGER.md](./HOSTINGER.md). `pnpm build` prepares Hostinger; CI no longer builds or publishes Vercel. The Vercel commands and configurations below are retained only for explicit compatibility testing.

Both Vercel configuration files now contain `git.deploymentEnabled=false`, using the [documented Vercel Git setting](https://vercel.com/docs/project-configuration/git-configuration). This local setting does not alter the remote project until a later push, and no push or deployment is part of this update. The existing hosted preview and domain/DNS have not been changed.

## Retained temporary frontend preview

The retained `vercel.json` profile builds only the Vite/Nitro storefront when explicitly invoked. `pnpm build:vercel` builds in production mode with `VITE_STOREFRONT_PREVIEW=true`; the default `pnpm build` uses Hostinger. The previously published preview URL is https://pikaanghana.vercel.app, from `codex/pikaanghana` in `octaleadsprivatelimited-cloud/pikaanghana`.

The preview reads the eight sample garments from bundled clothing data and images. Search, filtering, product variants, the local bag and local wishlist work without an API or database. Checkout, sign-in, account, admin and tracking pages display an opening-soon notice. No orders, payments or account changes are accepted. No MySQL credentials or backend environment variables are required for this profile. The custom domain is not configured by this change.

The retained profile uses framework **Services** and Node.js **24**, with only the `app` service. Automatic Git deployment is disabled in the local configuration. The API source is not built by this profile.

Validate the exact deployment output with:

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm exec tsc --noEmit
pnpm build:vercel
node scripts/smoke-frontend-preview.mjs
node scripts/check-public-secrets.mjs .vercel/output/static
```

The smoke check renders thirteen pages with all backend fetches blocked, checks unavailable ordering, real 404 responses and the single frontend function.

## Future full commerce profile

`vercel-commerce.json` preserves the two-service configuration. After completing the production setup below, replace `vercel.json` with that profile. Its frontend build uses `pnpm build:vercel:commerce`, with preview mode disabled. Its API build uses `pnpm --dir commerce-api build:vercel` to package an explicit CommonJS entry and bundle, avoiding ESM imports being loaded as CommonJS in Vercel's Express runtime. `pnpm --dir commerce-api smoke:vercel` checks runtime loading plus admin and webhook authorization.

This optional configuration contains two independently built services:

| Service | Root | Framework | Role |
| --- | --- | --- | --- |
| `app` | `.` | `vite` | React storefront, server-rendered with Nitro, client-side navigation |
| `commerce-api` | `commerce-api` | `express` | Commerce, authentication, admin, integrations and signed webhooks |

The project framework in Vercel must be **Services**. The individual frontend service framework is **Vite**, not TanStack Start. Use Node.js 24. The production branch is `codex/pikaanghana` in `octaleadsprivatelimited-cloud/pikaanghana`. Do not reuse another client's Vercel project.

## Routing and the runtime binding

Public `/api/*`, `/webhooks/*`, `/uploads/*`, `/robots.txt`, `/sitemap.xml`, numbered sitemaps and `/merchant-feed.xml` enter the API. All remaining paths enter `app`, whose Nitro output handles assets, HTML, deep links and real 404 responses. Prefixes are preserved: `/api/v1/products` remains `/api/v1/products` inside Express. Existing authentication and webhook signature checks still apply. Health and readiness endpoints have no public backend rewrite.

`app` declares one binding to `commerce-api`. Vercel injects **`COMMERCE_API_URL`**, used by server rendering at request time in `src/lib/commerce-service.ts`. Do **not** add this variable to Vercel settings, `.env`, a build definition or a `VITE_*` variable. Bindings do not run in builds or middleware. Browser code calls the same-origin public `/api/v1/*` routes, never the internal binding URL. There is no reverse binding.

`src/entry-client.tsx`, `src/entry-server.ts` and `src/render.tsx` replace TanStack Start. Router and Query remain ordinary client/router libraries. There are no Start server-function endpoints and no vulnerability override. SSR uses fresh catalog data and nonce-protected bootstrap scripts. Hostinger's in-process readers are retained for its separate build target.

## Required production setup

Configure these privately in the pikaanghana Vercel project before enabling production traffic:

- `APP_URL=https://pikaanghana.com`, `VITE_PUBLIC_SITE_URL=https://pikaanghana.com`, `VITE_COMMERCE_API_URL=` (empty), exact HTTPS `CORS_ORIGINS` for the approved domains. Preview environments need their own exact approved origin/settings, not a wildcard CORS allowance.
- A dedicated hosted MySQL `DATABASE_URL` and `USE_DATABASE=true`. Local Docker ports and volumes cannot be reached from Vercel. Run `pnpm --dir commerce-api db:deploy` with the production credentials before using the API. Do not seed demo products into production automatically.
- Fresh production `JWT_SECRET`, `JWT_REFRESH_SECRET` and `INTEGRATION_ENCRYPTION_KEY`. Never upload local `.env` or copy secrets from another client.
- Client-owned Firebase settings and `STORE_ADMIN_EMAIL` for Google sign-in/admin; payment, shipping, email and analytics settings as needed. They remain disconnected until the client supplies accounts. Production readiness checks intentionally block unconfigured live payment/shipping flows.
- **Durable media storage:** select `MEDIA_STORAGE_PROVIDER=s3` and configure the dedicated S3-compatible endpoint, bucket, credentials, signing region and key prefix. Set `PUBLIC_UPLOAD_BASE_URL` to the public image/CDN URL for that prefix; the adapter does not change bucket permissions. Production Vercel functions reject local-disk uploads. `/uploads/*` preserves legacy routing but does not turn local files into durable storage. Admin editors show configuration status, not a successful connection test. Existing files are not migrated automatically, and published files are retained after references are removed. See README.md for the storage contract.
- **Notification worker:** the default export in `src/app.ts` initializes the API without starting the standalone server's repeating worker. Run `pnpm --dir commerce-api notifications:process` on a secure scheduler/worker against the same database for email retries. Do not rely on a function instance staying alive after requests.

The repository contains backend source and migrations, not a production database, user accounts or uploaded images. Database/media/worker setup is required before claiming full production readiness.

## Local full commerce services check

Use the full commerce configuration above before running this gateway check. It is not needed for the temporary frontend deployment.

```sh
pnpm install --frozen-lockfile
pnpm --dir commerce-api install --frozen-lockfile
docker compose up -d --wait mysql redis
pnpm --dir commerce-api db:deploy
pnpm dev:services
```

This runs `vercel dev -L --listen 127.0.0.1:5210`, loads the ignored local `.env` and adds only that gateway's exact origin to the child process's `CORS_ORIGINS`. Set `SERVICES_PORT` to use another unoccupied local port. `vercel dev` supplies the binding itself; do not manually provide it. Local mode does not fetch cloud environment variables. Use development credentials only.

## Validation and publication

```sh
pnpm lint
pnpm exec tsc --noEmit
pnpm build:api
pnpm test:api
pnpm build:vercel
node --env-file=.env scripts/check-public-secrets.mjs .vercel/output/static
pnpm audit --prod --audit-level=high
```

`.gitignore` and `.vercelignore` exclude secrets, dependencies, generated builds, local media/database files and QA artifacts. Keep `DANGEROUSLY_DEPLOY_VULNERABLE_TANSTACK_START_XSS` unset.
