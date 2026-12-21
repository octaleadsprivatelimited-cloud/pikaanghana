# Local browser notifications

Sign in as a fixture customer on localhost. Open **Account → Notifications** and choose **Enable desktop notifications**. The browser asks for permission on that action. A browser with desktop notifications and Web Locks support is required.

An unread account update created after consent can display a generic notification while the signed-in Notifications page remains open. Enable the separate promotional option to receive alerts for new local push campaign previews. The existing marketing consent rules still apply. The browser alert omits names, order details, and campaign content. Open the account inbox to read the update.

Turning off desktop notifications stops this browser profile from showing new alerts for the account. Browser permission can also be revoked through the browser's site settings. New alerts require an open account page. Email, SMS, and WhatsApp previews stay in the local fixture inbox.

Run the Chromium smoke check with `node scripts/smoke-browser-notices.mjs`. It uses a temporary browser profile and does not change your normal browser settings.
