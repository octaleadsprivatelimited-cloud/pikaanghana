# pikaanghana handoff

Brand: **pikaanghana** · Category: **women's clothing** · Domain: **pikaanghana.com** · Support: **support@pikaanghana.com**.

The repository contains the pikaanghana storefront, commerce API, active MySQL migrations and clothing assets. Environment files, local database records, uploads and generated build output are excluded from Git.

Deployment target: **Hostinger Node.js hosting**, with the storefront and API in one application. `pnpm build` creates the full build and `pnpm start` launches `hostinger.mjs` in production. This is local preparation only; hosting, domain/DNS, repository publication and production data have not been changed. See [HOSTINGER.md](./HOSTINGER.md) before a future deployment. Vercel configurations are retained for compatibility with automatic Git deployment disabled in the local files.

| Resource | New client |
| --- | --- |
| Desktop folder | pikaanghana |
| Git branch | codex/pikaanghana |
| Git remote | https://github.com/octaleadsprivatelimited-cloud/pikaanghana.git |
| Frontend / API | 5190 / 4020 |
| MySQL / database | 3312 / pikaanghana |
| Redis | 6392 |
| Docker project | pikaanghana |
| Volumes | pikaanghana_mysql / pikaanghana_redis / pikaanghana_uploads (project scoped) |
| Cookies and browser data | pikaanghana namespaced |
| Persistent-disk uploads | ~/.local/share/pikaanghana/<hostname>/uploads |
| Optional object storage | Dedicated S3-compatible bucket/prefix, configured privately |
| Supplied domain/email | Configured in brand and metadata settings |
| External services | Unconfigured; client accounts required |

The local demo uses a dedicated pikaanghana database. Eight sample garments include sizes, colours, per-variant stock, care/fit specifications and sample size-guide text. No live payments or messages are sent by browsing the preview. Final photographs, measurements, return terms and business details remain for client approval. The support email is a public contact and is not an authentication allowlist.

Admin image uploads support local disk and an optional S3-compatible adapter. No bucket or external account is created by local setup. Published files are retained when product/branding references are removed; automatic cleanup is not enabled. See README.md for configuration and public image URL mapping.

Google and mobile OTP login are prepared for later Firebase integration, with provider readiness checks, verified account linking and phone-only customer accounts. Eighteen email templates and private sample previews are available; only the existing order-confirmation event is automatically queued. No external login, SMS or email provider has been connected. See [AUTH-AND-EMAIL.md](./AUTH-AND-EMAIL.md) for settings, migration and integration boundaries.
