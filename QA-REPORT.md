# pikaanghana verification — 15 October 2026

The repository contains the pikaanghana clothing storefront and commerce backend. Obsolete platform launch settings, migration archives and design notes were removed. Search documentation, product fixtures, order/SKU prefixes and branding contracts now describe the clothing store.

## Backend

- `pnpm setup:backend` builds the API, applies all six MySQL migrations, seeds missing sample garments and verifies the dedicated local database connection.
- Setup creates a private `.env` with unique secrets for a fresh checkout, preserves existing settings, and refuses an unrelated database before running commands. These behaviors were verified in an isolated temporary directory.
- The local catalog contains eight sample garments. Production sign-in, payments, shipping, email and analytics require the client’s provider accounts.
- Docker startup applies committed migrations and health checks report MySQL readiness. Upload persistence was verified across container replacement, with the API running as the unprivileged Node user.

## Completed checks

- 340 tests across 42 files passed, including real MySQL operations, authentication, checkout, inventory, payment reliability and privacy checks.
- Frontend lint, TypeScript and the API build passed.
- The new development smoke check passed: API GET/POST forwarding, invalid webhook rejection, catalog-backed SSR, discovery routes and private admin denial. Nitro development routing was corrected so same-origin API requests reach the backend.
- The live local preview returned all eight clothing products and rendered nine storefront/account/admin pages without unrelated store branding.
- Hostinger and Vercel production builds passed.
- Compiled rendering smoke passed for 24 storefront/account/admin pages, selected-variant prices, real 404s, document security headers and escaped hydration data.
- Startup smoke passed against an unresponsive database.
- Both production dependency audits found no known vulnerabilities.
- Both build targets passed the public asset scan, with private server secrets loaded for comparison.

Live deployment still needs a hosted MySQL database, private production secrets, durable media storage and the selected provider configuration. Vercel additionally needs a scheduled notification worker. See `VERCEL.md` and `commerce-api/DEPLOYMENT.md`.
