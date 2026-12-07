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

## 7 December 2026 — Product cards and interaction pass

- Rebuilt the homepage collection as four desktop columns and two mobile columns, with rounded portrait images, real photo controls, wishlist buttons, tax-inclusive prices and compact Add buttons. The existing sample illustrations and product information were retained.
- Added a shared, stock-aware size/colour dialog for homepage and shop additions. It waits for a confirmed save, prevents duplicate submissions and restores focus when closed. Product detail zoom now also activates when an image finishes loading under the pointer; manual zoom-out and thumbnail changes reset it correctly.
- Moved notifications to one shared toaster, including confirmed bag additions, a View bag action and persistence errors. Bag changes serialize across views and supported browser tabs, preserve legacy entries, use one atomic owner/entries cache and stop queued writes when the signed-in account changes. Failed writes do not report success. Checkout consumes only its captured quantities once after an accepted order, preserving later additions; payment confirmation no longer clears the bag again.
- Promotional dialogs now trap/restore focus, close with Escape and wait for forms, shopping dialogs and other offers. Offer frequency is recorded only when the offer actually opens. The homepage bag drawer also uses a focus-managed dialog.
- Verification: **398 tests passed across 49 files**, including 23 new browser-cart regressions and the existing real-MySQL suites. Frontend lint/typecheck, API build, development proxy smoke, full production build, 24-page compiled rendering smoke and startup smoke passed. The temporary Vercel frontend build and its 13-page smoke passed. Both public asset scans passed with 85 files checked per target.
- Fixed dependency audit failures with compatible patches for websocket-driver/extensions, Effect, glob, minimatch and fast-xml-parser. Both production dependency audits report zero findings at every severity. Frozen installs, WebSocket text/binary round trips and pre-start input handling, Effect validation, glob/minimatch boundary cases and XML parsing boundary checks passed. Existing overrides were retained; no audit checks were suppressed.
- Browser verification covered a four-column desktop layout at 1400 CSS pixels, a two-column narrow layout at 480 CSS pixels, no horizontal overflow, centered mobile logo, photo selection, option validation, successful add notification, drawer quantity changes, reload persistence, shop options and 2× zoom/reset. The final browser log check contained no warnings or errors. Browser-created bag entries were removed after testing.
- Firebase, live payment/email/courier credentials and custom-domain changes remain deferred. The public Vercel profile continues to disable ordering and private account features; these checks do not claim real provider transactions or authenticated account/admin browser testing.
