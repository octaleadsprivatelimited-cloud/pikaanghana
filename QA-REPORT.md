# pikaanghana local verification — 1 November 2026

This pass covers the React/TypeScript storefront and Express/Prisma/MySQL backend. A fullstack specialist implemented the commerce fixes; an independent security specialist reviewed consent, authorization, inventory and checkout concurrency. Integration and final verification were performed in the local workspace. These results describe checks before publication; the live release is verified separately.

## Completed development

- Newsletter signup now stores normalized email addresses and explicit consent in MySQL. Repeated signup preserves the original consent timestamp. Admin → Marketing → Newsletter provides permission-checked search, pagination and removal. Database failures do not produce a success message; signup does not send mail.
- Cart and wishlist changes are published only after persistence succeeds. Database reads return current contents across API instances. Account wishlist removal also updates browser storage, preventing removed items from returning.
- Public catalog, search, recommendations, discovery feeds and server rendering read current database product data. Checkout reads current variants and revalidates availability, prices and tax inside the order transaction.
- Existing product metadata saves preserve inventory and reservations. Stock changes continue through the audited inventory adjustment endpoint. Admin product and inventory views read current database values.
- Checkout locks each scoped idempotency key atomically. Matching retries return the accepted order; conflicting bodies cannot create multiple orders or stock changes. Public order references no longer depend on a process-local order count.
- Payment recovery, tracking, invoices and customer order history use targeted database reads while retaining payment-token, contact and ownership checks.
- Fixed the unauthenticated account/admin redirect render loop, tax-exclusive recommendation prices, an unlabeled quantity control, the clothing option label and the guest confirmation link to an inaccessible private invoice.
- Preserved the supplied palette, centered brand, transparent hero treatment, mobile bag-before-menu order and smooth alternate-image transition. Added detail illustrations only to the eight unchanged local sample products; edited media was preserved.
- Removed the mobile menu heading and tagline on home and inner pages. Product detail photos now support clipped, pointer-following 2× zoom, thumbnail resets and keyboard/tap controls, with reduced-motion and image loading/error handling.

## Verification results

- `pnpm setup:backend`: dedicated local MySQL and Redis healthy; all seven migrations applied; sample catalog seeded without replacing edited products; database connectivity verified.
- `pnpm --dir commerce-api test:db`: **375 tests passed across 48 files**, with no skipped tests. Includes real MySQL consent storage, concurrent cart creation, stock preservation, and simultaneous matching/conflicting checkout requests. Identity and external provider tests use isolated fixtures rather than live accounts or transactions.
- Frontend ESLint, TypeScript, API compilation and `git diff --check`: passed.
- Both production dependency audits: no known vulnerabilities. Targeted transitive patches include Seroval, qs and the optional Firebase dependency graph. Async and sync glob removal were checked in a disposable directory, preserving unmatched files.
- Full website build: passed. Compiled rendering checks passed for **24 storefront, account and admin pages**, including variant prices, real 404 responses, security headers, distinct CSP nonces and escaped hydration data.
- API CommonJS/Vercel bundle smoke: passed module loading, catalog/config responses, protected admin denial and signed-webhook enforcement.
- Development smoke: passed same-origin API GET/POST forwarding, catalog-backed rendering, discovery routes and private admin denial.
- Startup smoke: the server binds promptly while database initialization remains unavailable; it does not falsely report readiness.
- Temporary frontend build: passed. Its smoke checks cover **13 pages**, sample products and missing-product/API 404 behavior without a backend.
- Public asset scans passed for both builds with local private configuration loaded for comparison: **82 files per target**; no configured server secrets or private configuration files found.
- Browser checks passed local size/colour selection, bag persistence after reload, newsletter consent submission, guest COD checkout with GST, contact-verified tracking, alternate-image loading and account/admin redirects. The final checkout session logged no browser warnings or errors. Narrow-layout checks confirmed a centered logo, bag before menu and no horizontal content overflow.
- Browser-created order/newsletter fixtures were removed and their committed inventory restored. No real payments, courier bookings or messages were sent.

## Deferred configuration

Firebase setup is deferred at the user's request. Google sign-in and interactive account/admin access remain unavailable until configured; no bypass login was added. The requested administrator email is saved only in ignored local settings.

Live online payments, transactional email and courier services require the store's provider configuration and were not exercised against real accounts. Product illustrations, prices, stock and commercial details remain client samples requiring final approval before trading.

Vercel continues to use the temporary frontend-only profile; the full backend profile remains inactive and custom-domain configuration is unchanged. Local development uses http://localhost:5190/ with the API on port 4020, MySQL on 3312 and Redis on 6392.
