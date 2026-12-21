# Verify a local staging restore

Run this from the pikaanghana repository after installing the frontend and API dependencies and starting the local MySQL Compose service on loopback port 3312.

```sh
node scripts/local-staging.mjs
```

The runner creates two disposable schemas in the verified local MySQL container. It applies the current migrations, seeds a synthetic catalog and manual delivery settings, and restores an in-memory SQL dump into the second schema. It starts the API and storefront on temporary loopback ports. The storefront runs from a temporary source copy with a clean environment.

The smoke test checks that the restored storefront renders the synthetic product, quotes cash on delivery, and accepts one order on retry. It verifies that the source stock and orders stay intact. The staging API account has data access to the destination only. Payment, email, identity, and shipping providers use the isolated fixture configuration. The test checks certificate trust, known domain redirects and a read-only country preview.

The runner removes the generated schemas, accounts, listeners, and temporary files after the check. If cleanup fails, the command reports the disposable schema names. This command accepts no backup file. Use the separate local backup tool to verify encrypted backup archives.

## Open a local HTTPS preview

With a fixture storefront already running locally, start the preview and optionally include a country hostname.

```sh
LOCAL_STORE_MARKETS=gb.pikaanghana.localhost node scripts/local-store-hosting.mjs http://127.0.0.1:5190
```

The command prints the HTTPS port and the temporary certificate authority file. Use the printed port and file in a request to the fixture.

```sh
curl --cacert /path/to/ca.pem --resolve store.pikaanghana.localhost:PORT:127.0.0.1 https://store.pikaanghana.localhost:PORT/shop
```

`LOCAL_STORE_PRIMARY` sets the primary hostname. `LOCAL_STORE_ALIASES` accepts comma-separated redirect aliases. `LOCAL_STORE_HTTP_PORT` and `LOCAL_STORE_HTTPS_PORT` accept fixed TCP ports. To preview country presentation, enable a matching country under Admin → Local country markets and include its shown hostname in `LOCAL_STORE_MARKETS`. The country preview reads published language and display prices and sends checkout navigation back to the primary storefront. Use the regular loopback address for administration and test sign-in. The private certificate authority belongs to this preview process. Keep it out of the system trust store.

Set `LOCAL_STAGING_BROWSER=1` to check the actual country translation and display price in a temporary Chromium profile. The test also checks the local web app's manifest and offline behavior. Its worker provides a generic offline page for public storefront navigation and does not cache pages, products, or APIs.
