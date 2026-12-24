# Hostinger deployment preparation

Hostinger is the selected target for pikaanghana. This update prepares and tests the application locally; it does not publish code, replace a hosted website, enable Git auto-deployment or change DNS.

## Application settings

Use a Hostinger Node.js application that supports the repository's Node **24.x** requirement. A static-only upload cannot run accounts, orders, refunds or the admin API.

| Setting | Value |
| --- | --- |
| Repository | `octaleadsprivatelimited-cloud/pikaanghana` |
| Branch | `codex/pikaanghana` |
| Application directory | Repository root |
| Package manager | pnpm, matching `package.json` |
| Install command | `pnpm install --frozen-lockfile` |
| Build command | `pnpm build` |
| Start command | `pnpm start` |
| Server entry, if requested | `hostinger.mjs` |
| Intended public origin | `https://pikaanghana.com` |
| Static assets | `.output/public` |
| Server-rendering bundle | `.output/server/index.mjs` |

`pnpm build` delegates to `build:hostinger`: it installs/builds the API and builds Nitro's Node middleware with frontend-preview mode disabled. `pnpm start` sets production mode and starts the storefront, API and configured notification worker in one process. The application uses Hostinger's injected `PORT`, listens on `0.0.0.0` and binds before initializing MySQL. `/ready` stays HTTP 503 until initialization succeeds.

Do not select `dist` as a static website output or run only the frontend bundle. Keep `hostinger.mjs`, `.output`, the compiled `commerce-api/dist`, Prisma migrations and the API runtime dependencies together in the application release.

## Private production environment

Set values in the application's private hosting settings, not Git or a public `VITE_*` variable.

| Key | Configuration |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_URL` | `https://pikaanghana.com` |
| `CORS_ORIGINS` | Exact approved HTTPS storefront origins, separated by commas |
| `USE_DATABASE` | `true` |
| `DATABASE_URL` | Dedicated hosted MySQL connection; local Docker ports are not production credentials |
| `JWT_SECRET` | Fresh private random secret, at least 32 characters |
| `JWT_REFRESH_SECRET` | A separate fresh private random secret, at least 32 characters |
| `INTEGRATION_ENCRYPTION_KEY` | A third, distinct private encryption key, at least 32 characters. |
| `INTEGRATION_ENCRYPTION_PREVIOUS_KEY` | Temporary decryption fallback during an encryption-key change. |
| `PUBLIC_UPLOAD_BASE_URL` | `https://pikaanghana.com/uploads` for persistent local uploads |
| `MEDIA_STORAGE_PROVIDER` | `local` for persistent Hostinger storage, or configured `s3` |
| `VITE_COMMERCE_API_URL` | Empty; browsers use same-origin `/api/v1/*` |
| `VITE_STOREFRONT_PREVIEW` | `false`; the Hostinger build explicitly sets this |

The build explicitly uses `https://pikaanghana.com` for public metadata. Add `www` to CORS only if it is actually connected and approved. Keep `TRUST_PROXY` empty unless the exact trusted proxies are known; do not use a blanket trust setting. Do not set `VERCEL` or a Vercel `COMMERCE_API_URL` binding.

As an alternative to a full URL, the database resolver accepts the complete set `DATABASE_HOST`, `DATABASE_USER`, `DATABASE_PASSWORD` and `DATABASE_NAME`, plus optional `DATABASE_PORT`. Use these exact names; `DB_HOST`/`DB_USER` aliases alone are not read. Hostinger's database setup can supply `DATABASE_URL` directly. Supply the database host appropriate to the application, not the local development database.

Startup applies committed migrations using `prisma migrate deploy`; it never resets the database. `SEED_CATALOG` should remain unset for a real store. Its optional initial seed is limited to an empty product/order database and contains sample merchandise.

Provider integration remains deferred at the user's request. Google and Firebase Phone login are prepared in source. Before enabling them, configure this store's Firebase web settings and authorized domains, keep `GOOGLE_AUTH_ENABLED` enabled as required, and explicitly set `MOBILE_OTP_ENABLED=true` only after Phone/SMS setup. The first owner signs in through Google with `STORE_ADMIN_EMAIL`. After a transfer the database identifies the new owner. No bypass login is provided. Live payment, courier and email providers require the store's own configuration; production checks retain their normal restrictions. See [AUTH-AND-EMAIL.md](./AUTH-AND-EMAIL.md) for the exact configuration and 18 prepared email templates.

## Uploads, backups and worker

The default production upload directory is `~/.local/share/pikaanghana/<hostname>/uploads`, outside replaceable source releases. Verify that the account's storage persists there and include it with the database in backups. Override `UPLOAD_DIR` only with another verified persistent directory. A relative `uploads` directory inside a replaced release loses that protection.

The optional S3-compatible adapter is documented in [README.md](./README.md). It requires a dedicated bucket, explicit credentials and a public image/CDN URL; selecting it does not create the bucket or verify connectivity. Previously published images are retained after references are removed.

`hostinger.mjs` runs the notification worker in the same long-lived production process once MySQL is ready. A separate serverless scheduler is not required for this hosting path. Messages are still subject to the configured email provider and normal outbox processing.

For a planned encryption-key change, keep a verified backup and retain its old key securely for restore. Deploy the new encryption key and set the old key as `INTEGRATION_ENCRYPTION_PREVIOUS_KEY` on all running application instances and workers. With the service environment loaded, run the compiled rotation check from `commerce-api`.

```sh
node dist/scripts/rotate-integration-encryption.js
node dist/scripts/rotate-integration-encryption.js --apply
node dist/scripts/rotate-integration-encryption.js
```

The initial run verifies both ciphertext generations and reports counts. Applying rewrites previous-key records and skips writes when another process changed the record. When a fresh verification reports zero pending records, remove the fallback from the running services. If validation fails, keep both keys configured and investigate the unreadable record before completing the rollover. These commands apply to integration encryption, separate from the signing and refresh keys.

## Returns, refunds and customer/admin wiring

- Customers use Account → Returns for delivered-order issues and Account → Support for payment, delivery or other problems. Guest customers can contact the configured support address. The existing no-change-of-mind restriction and consumer-rights wording remain in the policy template.
- Staff review a request, approve it and record receipt before a return-linked refund. An approved refund amount is distinct from the whole order total. Pending/failed gateway results stay visible; only succeeded refunds count as money refunded.
- COD reimbursement records confirm an external reimbursement already completed by staff. They do not transfer funds or create a gateway payment. Their limits exclude delivery and account for merchandise, GST, discounts and earlier records.
- A received COD return with nothing due can be completed explicitly without a payment or zero-value reimbursement. Completed partial returns leave only unreturned purchased quantities available for another request.
- Marketing manages coupons, scheduled announcements, offers, popups and a private subscriber export. Settings manages delivery charges, the free-delivery threshold and payment incentives.
- The Shipping queue starts with packed orders and shows dispatch and delivery progress. Manual delivery uses the selected checkout policy and merchant-entered courier details. For Shiprocket, configure the store’s token, pickup PIN and pickup location in Integrations. Configure its callback at `https://pikaanghana.com/webhooks/delivery` and use the same dedicated security token in Shiprocket and the integration’s tracking webhook security token field.
- Configure the store’s Cashfree integration for the intended environment and point payment/refund callbacks to `https://pikaanghana.com/webhooks/cashfree`. Payments can be reconciled from Admin → Payments. A captured prepaid order must be fully refunded before cancellation.
- After an interrupted Cashfree order creation, use the order’s secure retry flow to recover its original gateway session before settling or cancelling it. If Shiprocket dispatch stops before AWB assignment, use the same order’s Resume dispatch action. Label generation and physical pickup are handled in Shiprocket.

## Local verification before a future release

```sh
pnpm lint
pnpm exec tsc --noEmit
pnpm build
pnpm --dir commerce-api test:db
node --env-file=.env scripts/check-public-secrets.mjs
node scripts/smoke-built-storefront.mjs
node scripts/smoke-hostinger-startup.mjs
pnpm test:dev
```

The database test command is for the dedicated local test database, never a production database. Local production-output smoke checks do not deploy to Hostinger or contact payment/courier services.

At the later deployment step, first identify the exact Hostinger website and existing content, preserve private environment keys and verify backups. Keep Git auto-deployment disconnected until publication is requested. After the release, check `/health`, `/ready`, actual product rendering, deep links, sign-in, permissions, checkout, returns/refunds, uploads and TLS on the approved domain. Domain ownership, DNS, certificates and real provider transactions have not been changed or verified by this local preparation.

## Legacy Vercel files

Vercel commands remain explicit compatibility tools in [VERCEL.md](./VERCEL.md), outside the default build and CI. Both local Vercel configuration files disable automatic Git deployments with `git.deploymentEnabled=false`. This local edit only takes effect on that service after a future push; it does not alter or remove the existing hosted preview now.
