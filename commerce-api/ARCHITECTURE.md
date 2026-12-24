# pikaanghana backend architecture

`src/` contains the React clothing storefront. `commerce-api/` contains the Express API, Prisma MySQL schema and active migration history. The repository serves one website: pikaanghana.

## Runtime

The default deployment uses Vercel Services: the storefront renders through Nitro and reads the API through the runtime `COMMERCE_API_URL` binding. Browser requests use same-origin `/api/v1/*` routes. The optional Hostinger entry point combines both services in one Node.js 24 process.

MySQL stores garments, size/colour variants, stock, customers, orders, refresh sessions, integrations and notification queues. Redis is optional; the current application does not use it for authentication or inventory correctness. Request rate limits are process-local.

## Commerce and authentication

Checkout recalculates prices, taxes, coupons and inventory on the server. Database transactions, row locks and idempotency keys protect reservations, payments and stock changes. Online payment acceptance requires provider verification or a validated webhook; browser callbacks alone cannot mark an order paid.

Customers and the administrator use Google through the client’s Firebase project. Only the verified identity matching the current database owner (initially `STORE_ADMIN_EMAIL`) receives ADMIN access. Access tokens expire; refresh sessions and disabled accounts are checked against MySQL. Integration credentials are encrypted with `INTEGRATION_ENCRYPTION_KEY` and excluded from public responses.

## Media and notifications

Admin image uploads are validated, converted and written to `UPLOAD_DIR`. Local Docker uses the persistent `pikaanghana_uploads` volume. Hostinger uses a durable directory outside release folders. Vercel requires a separately configured durable media adapter or a persistent API before admin uploads are enabled.

Accepted COD orders and verified online payments queue an order confirmation in MySQL. The standalone API and Hostinger process run the notification worker; Vercel needs a separate scheduled worker against the same database. Delivery requires the client’s email provider credentials and verified sender.

## Setup and checks

Run `pnpm setup:backend` for the dedicated local database. Hosted environments require private production secrets and `prisma migrate deploy`; sample catalog data is not seeded automatically in production. See [DEPLOYMENT.md](./DEPLOYMENT.md), [VERCEL.md](../VERCEL.md) and [HOSTINGER.md](../HOSTINGER.md).

GitHub Actions checks migrations and API behavior against MySQL and MariaDB, frontend lint and TypeScript, dependency advisories, both production builds, compiled rendering and startup behavior. It has no deployment or branch-promotion job.
