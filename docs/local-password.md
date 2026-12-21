# Local password fixtures

Set `LOCAL_PASSWORD_AUTH=true` in the local environment and restart the API. The password workspace uses the loopback storefront, API, and MySQL database. Use synthetic `@example.test` addresses.

- A shopper chooses **Register** on the sign-in page. The store owner signs in with Google, opens **Settings → Local password fixture outbox**, reveals the registration link, and uses it to create the synthetic account. Use another browser profile to exercise shopper sign-in separately.
- A synthetic staff member signs in with verified Google, adds a staff passkey, then adds a local password in their staff account. Every new staff session started with a password requires a passkey. The store owner continues to sign in with Google.
- The shopper or staff member requests a recovery link from the sign-in page. The local owner reveals it from the fixture outbox. Links expire after 20 minutes, can only be revealed once, and can only be used once. The application sends no email or SMS.
- A signed-in user can change their local password from their account. Both change and recovery revoke the user's other sessions and preserve connected Google identities and staff passkeys.

The password API requires an explicit local flag and direct loopback access. Keep the flag disabled outside the test workspace.
