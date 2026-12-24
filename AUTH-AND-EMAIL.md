# Authentication and email preparation

The systems below are configured in source for later provider integration. No Firebase project, SMS service, email account or hosting deployment was created. Missing credentials leave Google/mobile sign-in unavailable, and the email worker defers delivery rather than reporting success.

## Google and mobile login

Both browser methods use the existing Firebase SDK and exchange a verified ID token for the store's own short-lived access token and HTTP-only refresh cookie. The backend verifies the configured project and actual sign-in provider; an arbitrary email address, phone contact or six-digit string cannot create a session.

| Private hosting key | Purpose |
| --- | --- |
| `FIREBASE_PROJECT_ID` | This store's Firebase project |
| `FIREBASE_API_KEY` | The project's public web API key, supplied to the browser through the API |
| `FIREBASE_AUTH_DOMAIN` | Approved Firebase authentication domain |
| `FIREBASE_APP_ID` | This store's web application identifier |
| `GOOGLE_AUTH_ENABLED` | Google is available only with complete configuration and without this flag set to `false` |
| `MOBILE_OTP_ENABLED` | Must explicitly be `true` before mobile OTP can be used; defaults to disabled |
| `STORE_ADMIN_EMAIL` | Initial verified Google owner. Admin → Settings → Admin email transfers ownership through a 24-hour in-app invitation. |

At the later integration step, enable Google and Phone in the client's Firebase project, configure approved website domains and the SMS region/quota settings, then supply these values privately in Hostinger. The current mobile workflow accepts Indian `+91` mobile numbers. Google's reCAPTCHA verification and Firebase SMS challenge are part of the real phone flow; there is no hard-coded OTP, emulator bypass or pretend delivery mode. See the [Firebase phone authentication guide](https://firebase.google.com/docs/auth/web/phone-auth).

The login page offers Google and mobile entry, six-digit SMS verification, resend cooldown, change-number handling and retry/error states. A phone-only account stores no fabricated email address. Checkout can separately request an email address for its receipt.

Phone sign-in creates customer access only. Administrator access remains tied to the configured verified Google identity. Changing an account's contact mobile number does not connect a login method. Customers explicitly verify/link a new method under Account → Profile settings; existing accounts are never silently merged. A recent sign-in is required to change authentication methods, and refresh does not reset the original authentication time. Account deletion requires fresh proof from a connected identity.

## API contracts

| Endpoint | Payload / result |
| --- | --- |
| `GET /api/v1/auth/providers` | Public readiness for `google`, `mobileOtp` and Firebase web configuration; no server secrets |
| `POST /api/v1/auth/google` | `{ "credential": "<Firebase Google ID token>" }` |
| `POST /api/v1/auth/mobile` | `{ "credential": "<Firebase Phone ID token>" }` |
| `GET /api/v1/account/auth-methods` | Authenticated linked-method status and the verified mobile identity |
| `POST /api/v1/account/auth/google/link` | Authenticated recent customer session plus a fresh Google `credential`; designated admin identities are excluded |
| `POST /api/v1/account/auth/mobile/link` | Authenticated recent customer session plus a fresh Phone `credential` |
| `DELETE /api/v1/account` | `confirmation: "DELETE"` and fresh `googleCredential` or `mobileCredential` |

Firebase sends and verifies the SMS. The store does not accept raw OTP codes at its API or expose a code through logs. The legacy server `/mobile/request` and `/mobile/verify` routes remain disabled. Backend rate limits, account status, identity collisions, session revocation and permission checks still apply.

The migration `20261207000000_phone_customer_accounts` makes `User.email` nullable and adds the verified `AuthIdentity.mobile` field. It does not fabricate email addresses or convert contact numbers into authentication identities. Apply migrations to the intended database as part of a future approved release; local tests use the dedicated development database.

## Email templates and preview

The catalog contains 18 branded, responsive HTML/plain-text templates:

- Welcome and a confirmed sign-in notice.
- Order confirmation, cancellation, dispatch and delivery.
- Pending and unsuccessful payments.
- Return request, approval, rejection, receipt and zero-due completion.
- Pending, successful and unsuccessful refunds.
- Support acknowledgement and a customer-visible support reply.

Admin → Integrations → Communication shows safe sample previews. Its API requires settings or marketing permission; it renders no real customer records and cannot send an email. The HTML preview is sandboxed with scripts disabled. Required fields are shown beside each template.

To regenerate a local review gallery:

```sh
pnpm --dir commerce-api exec tsx scripts/preview-email-templates.ts
```

Output: `.artifacts/email-templates/index.html`, individual HTML/text samples and a catalog. These generated files are ignored by Git. Sample preview references and customer details are illustrative.

## Delivery adapter and later integration

The existing email adapter uses Resend. Configure an EMAIL integration in Admin → Integrations with encrypted `apiKey` credentials and public `fromEmail`/optional `fromName`, in the matching TEST or LIVE environment. Verify the sender domain with the chosen provider at the later setup step. Private keys do not belong in `VITE_*`, templates or the repository.

The worker processes only the explicit transactional EMAIL template allowlist. It validates recipient/required fields, escapes user content, generates action links from the server-approved application origin and keeps provider retry/idempotency protections. Missing credentials defer queued messages without claiming delivery. OTP SMS is handled by Firebase and never sent through this email queue.

The database queues confirmation, cancellation, dispatch, and delivery messages with the order update. It also queues recorded return requests and decisions, submitted and settled provider refunds, confirmed external COD reimbursements, and support acknowledgements and reply alerts. Reply alerts link to the signed-in conversation. Retries reuse the event’s notification ID. Account welcome, sign-in, and standalone payment status templates remain available as previews. Newsletter consent and export are separate from this transactional queue.

Hostinger's long-lived process runs the configured notification worker after database initialization. See [HOSTINGER.md](./HOSTINGER.md) for runtime setup. No external delivery or provider connection was tested in this local pass.
