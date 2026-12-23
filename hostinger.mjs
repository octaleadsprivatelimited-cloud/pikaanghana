import { fileURLToPath } from "node:url";
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
const requireApi = createRequire(new URL('./commerce-api/package.json', import.meta.url));
import { coalescePublicReads } from './commerce-api/dist/src/public-reads.js';
import { prepareHostingerDatabase } from './commerce-api/dist/src/hostinger-startup.js';
import { baseSecurityHeaders, storefrontRequestPath } from './commerce-api/dist/src/http-security.js';

const origin = new URL(process.env.APP_URL || 'http://localhost:5190').origin;
process.env.CORS_ORIGINS ||= origin;
process.env.PUBLIC_UPLOAD_BASE_URL ||= `${origin}/uploads`;
// Hostinger replaces release directories on deployment. Keep uploaded catalog
// images in an application-specific directory outside the checkout.
process.env.UPLOAD_DIR ||= process.env.NODE_ENV === 'production'
  ? join(homedir(), '.local', 'share', 'pikaanghana', new URL(origin).hostname, 'uploads')
  : 'uploads';
process.env.USE_DATABASE ||= 'true';
let ready = false;
let markReady;
const initialized = new Promise(resolve => { markReady = resolve; });
const privatePath = /^\/(admin|account|cart|checkout|login|track|transaction|wholesale|vendor|api|webhooks)(\/|$)/;
const server = createServer(async (req, res) => {
  for (const [name, value] of Object.entries(baseSecurityHeaders(process.env.NODE_ENV === 'production'))) res.setHeader(name, value);
  const path = storefrontRequestPath(req.url, origin);
  if (path === null) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Invalid request target.');
    return;
  }
  if (!ready && path !== '/ready' && path !== '/health') {
    // New Hostinger workers can receive traffic during initialization. Hold the
    // first customer request briefly instead of showing a cold-start error page.
    await new Promise(resolve => {
      const timeout = setTimeout(resolve, 10_000);
      initialized.then(() => { clearTimeout(timeout); resolve(); });
    });
  }
  if (!ready) {
    res.writeHead(503, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Retry-After': '1',
    });
    res.end(JSON.stringify({ success: false, error: { code: 'SERVICE_STARTING', message: 'The store is starting. Please retry shortly.' } }));
    return;
  }
  if (privatePath.test(path)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'private, no-store');
  }
  if (/^\/(api|webhooks|uploads)(\/|$)/.test(path) || ['/health', '/ready', '/robots.txt', '/merchant-feed.xml', '/meta-catalog.tsv'].includes(path) || /^\/sitemap(?:-\d+)?\.xml$/.test(path)) app(req, res);
  else serveStatic(req, res, () => Promise.resolve(middleware(req, res)).catch(error => {
    console.error('Storefront request failed', error);
    if (!res.headersSent) { res.statusCode = 500; res.end('The store is temporarily unavailable.'); }
    else res.destroy();
  }));
});
// Hostinger expects listen() within three seconds. Bind before migrations, but
// keep every route unavailable until persistent storage and the app are ready.
const port = Number(process.env.PORT || '4020');
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '0.0.0.0', () => {
    server.removeListener('error', reject);
    console.log(`Storefront and API listening on port ${port}; initializing database.`);
    resolve();
  });
});
await prepareHostingerDatabase();
const [{ createApp }, { loadGst }, { storefrontProductDetailDto, storefrontProductDto }, { isStorefrontProduct }, { productRelationshipIds }, { startNotificationWorker }, { middleware }] = await Promise.all([
  import('./commerce-api/dist/src/app.js'),
  import('./commerce-api/dist/src/gst.js'),
  import('./commerce-api/dist/src/admin-products.js'),
  import('./commerce-api/dist/src/catalog-publication.js'),
  import('./commerce-api/dist/src/product-presentation.js'),
  import('./commerce-api/dist/src/notification-worker.js'),
  import('./.output/server/index.mjs'),
]);
const serveStatic = requireApi('express').static(fileURLToPath(new URL('./.output/public/', import.meta.url)));
const { app, config, store, persistence, readStorefront, readContentPage, readCollections, readStoreTheme, readHeroSlides, readStyleImages } = await createApp();
globalThis[Symbol.for('pikaanghana.publicStorefrontReader')] = readStorefront;
globalThis[Symbol.for('pikaanghana.publicContentPageReader')] = readContentPage;
globalThis[Symbol.for('pikaanghana.publicCollectionsReader')] = readCollections;
globalThis[Symbol.for('pikaanghana.publicStoreThemeReader')] = coalescePublicReads(readStoreTheme);
globalThis[Symbol.for('pikaanghana.publicHeroSlidesReader')] = coalescePublicReads(() => readHeroSlides(new URL(origin).hostname));
globalThis[Symbol.for('pikaanghana.publicStyleImagesReader')] = coalescePublicReads(() => readStyleImages(new URL(origin).hostname));
globalThis[Symbol.for('pikaanghana.publicCatalogReader')] = coalescePublicReads(async () => {
  const products = persistence ? await persistence.readStorefrontProducts() : store.listProducts();
  const { policy } = await loadGst(persistence?.db, new URL(origin).hostname);
  return products.filter(product => isStorefrontProduct(product)).map(product => storefrontProductDto(product, policy));
});
globalThis[Symbol.for('pikaanghana.publicProductReader')] = coalescePublicReads(async (key) => {
  const products = persistence ? null : store.listProducts().filter(product => isStorefrontProduct(product));
  const product = persistence ? await persistence.readStorefrontProduct(key) : products.find(item => item.id === key || item.slug === key);
  if (!product) return null;
  const ids = productRelationshipIds(product.presentation);
  const visible = ids.length ? (persistence ? await persistence.readStorefrontProducts(ids) : products.filter(item => ids.includes(item.id))) : [];
  const { policy } = await loadGst(persistence?.db, new URL(origin).hostname);
  return storefrontProductDetailDto(product, new Set(visible.map(item => item.id)), policy);
});
const stopNotifications = persistence && config.NODE_ENV === 'production'
  ? startNotificationWorker({ db: persistence.db, config }) : async () => {};
ready = true;
markReady();
console.log('Storefront and API are ready.');
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  if (stopping) return;
  stopping = true;
  server.close(async () => { await stopNotifications(); await persistence?.disconnect(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
});
