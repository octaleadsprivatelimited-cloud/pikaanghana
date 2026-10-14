# Vercel deployment

This repository contains two independently built services in `vercel.json`:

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
- **Durable media storage:** existing admin image uploads write to `UPLOAD_DIR`. Vercel Functions do not provide a durable writable filesystem. The `/uploads/*` rewrite preserves the current API path but does not make uploads persistent. Connect a durable object-storage adapter (or a separately hosted persistent API) before enabling admin uploads; an HTTPS `PUBLIC_UPLOAD_BASE_URL` alone does not configure storage.
- **Notification worker:** the default export in `src/app.ts` initializes the API without starting the standalone server's repeating worker. Run `pnpm --dir commerce-api notifications:process` on a secure scheduler/worker against the same database for email retries. Do not rely on a function instance staying alive after requests.

The repository contains backend source and migrations, not a production database, user accounts or uploaded images. Database/media/worker setup is required before claiming full production readiness.

## Local services check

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

`.gitignore` and `.vercelignore` exclude secrets, dependencies, generated builds, local media/database files and QA artifacts. Confirm the proposed service names, public paths and binding direction with the owner before pushing this deployment configuration or redeploying. Keep `DANGEROUSLY_DEPLOY_VULNERABLE_TANSTACK_START_XSS` unset.
