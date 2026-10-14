# pikaanghana verification — 14 October 2026

- All 334 automated tests passed, including the real MySQL tests, authentication, inventory, checkout, coupons, payments and security checks.
- Frontend lint, TypeScript and the full production build passed.
- Compiled SSR smoke verified 24 storefront/account/admin pages, real 404s, private transaction caching, variant pricing and document security headers.
- Production startup smoke passed, and the public asset scan checked 71 files with the new local server secrets loaded: no secrets or private configuration files were exposed.
- The client database contains 8 sample garments, 63 size/colour variants, 0 customer accounts, 0 orders and 0 live integrations.
- Mobile UI: the Kurtas & Sets filter showed two styles; the size guide opened with product-specific sample measurements and the supplied support address. Sizes appeared in XS, S, M, L, XL order. Selecting only M did not enable purchase; selecting Rose completed the variant.
- Mobile bag retained Rose Cotton Kurta Set, M / Rose. WELCOME10 discounted the sample ₹1,499 item by ₹149.90, producing ₹1,349.10 before GST. Checkout retained the variant and coupon and quoted ₹1,424.05 including sample GST ₹74.95 and free shipping. No order was placed; the test bag was cleared.
- Mobile checkout had no horizontal page overflow; coupon input and button were 44px tall.
- Brand configuration returned name pikaanghana, email support@pikaanghana.com and domain pikaanghana.com. Contact links and canonical metadata use these supplied details. Google sign-in stays disabled until the client's own Firebase project is configured.
- Source credentials, Firebase project, tracking IDs, customer data and repository remotes were not copied. New cookies, browser storage, JWT secrets, database and uploads are client-specific.
- Existing store source/deployment settings were not changed. This client uses ports 5190 (frontend), 4020 (API), 3312 (MySQL) and 6392 (Redis).

Desktop/mobile screenshots are saved locally under `.artifacts/`. The local preview is not a publication to pikaanghana.com. Final product photos, measurements, stock, prices, taxes, policies and live integrations remain for client setup.

## Vite and Vercel services migration

- Removed `@tanstack/react-start` and Start server-function endpoints. Vite/Nitro now render React with TanStack Router; no vulnerability bypass is configured.
- All **339 tests** passed across 42 files, including real MySQL tests and new runtime-binding/development-image CSP checks. Frontend lint/TypeScript, Express build, Hostinger alternative build and the Vercel production build passed. Both production dependency audits reported no known vulnerabilities.
- Compiled rendering smoke passed for 24 pages, real 404 responses, private-page caching, per-document CSP nonces, selected-variant prices, retired Start endpoint rejection and escaping hostile HTML/hydration data. Startup smoke passed. The Vercel public-asset scan checked 74 files without finding configured server secrets or private files.
- `vercel dev -L` detected `app` (Vite) and `commerce-api` (Express). Storefront and `/api/v1/products` returned 200; the app read products and settings over the CLI-generated binding. Robots, sitemap and merchant feed returned 200. A nonexistent sitemap page returned 404; an unsigned webhook returned 401; public `/health` returned the frontend's 404.
- At 395px mobile width, there was no horizontal overflow. Size M plus Rose enabled adding the correct variant. Cart and checkout retained `WELCOME10`, deducting ₹149.90 from ₹1,499 to ₹1,349.10 before final tax/delivery calculation. No order was submitted, and the test bag was cleared. Logo, hero and sample product images loaded after local service-asset routing was corrected.
- Existing Varahi and Ruchi repositories remained clean at `ed88fd1` and `35b3018`. The normal pikaanghana preview remains on port 5190. Temporary service test processes/tabs are cleaned up after verification.
- Deployment changes await the owner's requested confirmation of service names, public routing and binding direction. Full production operation additionally needs hosted MySQL, durable media storage, a notification worker and the client's live integration credentials; see `VERCEL.md`.
