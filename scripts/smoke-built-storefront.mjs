import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { middleware } from '../.output/server/index.mjs';
import { defaultStorefrontConfig } from '../commerce-api/dist/src/storefront-config.js';

// Exercise the actual compiled SSR bundle while no API is listening at PORT.
// This reproduces hosted environments where same-process loopback fetch fails.
process.env.PORT = '9';
process.env.APP_URL = 'https://pikaanghana.com';
let catalog = [];
const readerKey = Symbol.for('pikaanghana.publicCatalogReader');
globalThis[readerKey] = () => catalog;
const settingsReaderKey = Symbol.for('pikaanghana.publicStorefrontReader');
let storefrontSettings = { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 62, freeShippingThreshold: 800 };
globalThis[settingsReaderKey] = async () => storefrontSettings;
const server = createServer((req, res) => middleware(req, res));
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const request = path => new Promise((resolve, reject) => {
  get({ hostname: '127.0.0.1', port, path }, response => {
    let body = '';
    response.setEncoding('utf8');
    response.on('data', chunk => { body += chunk; });
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    response.on('error', reject);
  }).on('error', reject);
});

try {
  const nonces = new Set();
  const pages = ['/', '/shop', '/cart', '/checkout', '/login', '/track', '/account', '/privacy', '/terms', '/shipping-returns', '/contact',
    ...['overview', 'products', 'orders', 'customers', 'returns', 'support', 'inventory', 'payments', 'shipping', 'marketing', 'analytics', 'integrations', 'settings'].map(section => `/admin/${section}`)];
  for (const path of pages) {
    const response = await request(path);
    assert.equal(response.status, 200, `${path} must render without loopback API access`);
    assert.ok(!response.body.includes('google-site-verification'), 'do not inherit another client’s verification metadata');
    assert.ok(!response.body.includes('Rose Cotton Kurta Set'), 'an empty live catalog must not render sample products');
    assert.ok(!response.body.includes('new Error("fetch failed")'));
    assert.equal((response.body.match(/<link\b[^>]*rel="canonical"/g) || []).length, 1, 'render one canonical URL');
    const csp = response.headers['content-security-policy'];
    const nonce = csp?.match(/'nonce-([A-Za-z0-9_-]{43})'/)?.[1];
    assert.ok(nonce, `${path}: send a document-specific CSP nonce`);
    assert.ok(!nonces.has(nonce), 'never reuse a document nonce'); nonces.add(nonce);
    assert.equal(response.headers['x-frame-options'], 'DENY');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    for (const script of response.body.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (!script[2].trim() || /type="application\/ld\+json"/.test(script[1])) continue;
      assert.ok(script[1].includes(`nonce="${nonce}"`), `${path}: bootstrap scripts must carry the framework nonce`);
    }
  }
  const home = await request('/');
  const heroEnd = home.body.indexOf('</section>', home.body.indexOf('class="hero home-hero"'));
  const afterHero = home.body.slice(heroEnd + '</section>'.length).match(/<section\b([^>]*)>/)?.[1];
  assert.ok(afterHero?.includes('id="new"'), 'home favourites must immediately follow the hero');
  assert.ok(!home.body.includes('pikaanghana favourites') && !home.body.includes('Pure, aromatic and full of flavour.'), 'removed product headings must not remain in rendered markup');
  assert.ok(home.body.includes('story story-compact'), 'render the compact spice promise');
  assert.ok(home.body.includes('₹62 delivery') && home.body.includes('₹800'), 'SSR must use saved delivery prices before hydration');
  storefrontSettings = { ...storefrontSettings, deliveryCharge: 89, freeShippingThreshold: 799 };
  const updatedShop = await request('/shop');
  assert.ok(updatedShop.body.includes('₹89 delivery') && updatedShop.body.includes('₹799'), 'fresh SSR must read the replacement policy');
  assert.ok(!updatedShop.body.includes('₹62 delivery') && !updatedShop.body.includes('₹999'), 'old shipping prices must not remain in rendered markup');
  const missing = await request('/product/not-a-real-product');
  assert.equal(missing.status, 404);
  assert.ok(missing.body.includes('We couldn’t find this page.'));
  const unknown = await request('/this-page-does-not-exist');
  assert.equal(unknown.status, 404);
  assert.ok(unknown.body.includes('Explore the shop'));
  assert.ok(unknown.body.includes('Page not found | pikaanghana'));
  const transaction = await request('/transaction/FW-smoke');
  assert.equal(transaction.status, 200);
  assert.ok(transaction.body.includes('noindex, nofollow'));
  assert.equal(transaction.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(transaction.headers['cache-control'], 'private, no-store');
  catalog = [{
    id: 'smoke-pepper', name: 'Smoke test pepper', category: 'Kurtas & sets', description: 'A local smoke-test fixture only.', status: 'ACTIVE', taxRate: 5,
    media: [{ type: 'IMAGE', url: '/uploads/pepper.jpg', alt: 'Pepper', position: 0 }],
    variants: [
      { id: 'pepper-100', sku: 'P100', title: '100 g', price: 129, mrp: 149, stock: 5, reserved: 0, attributes: { Weight: '100 g' } },
      { id: 'pepper-250', sku: 'P250', title: '250 g', price: 279.5, mrp: 299, stock: 3, reserved: 0, attributes: { Weight: '250 g' } },
    ],
  }];
  const product = await request('/product/smoke-pepper?variant=pepper-250');
  assert.equal(product.status, 200);
  assert.match(product.body, /detail-price[^>]*>₹293\.48/);
  assert.ok(product.body.includes('"price":"293.48"'));
  assert.ok(product.body.includes('variant=pepper-250'));
  const retiredEndpoint = await request('/_server/removed?payload=%3Cscript%3Ewindow.xss%3D1%3C%2Fscript%3E');
  assert.equal(retiredEndpoint.status, 404, 'retired Start server-function URLs must never execute');
  assert.ok(!retiredEndpoint.body.includes('<script>window.xss=1</script>'));
  catalog[0].name = '</script><script>window.xss=1</script>';
  const hostileData = await request('/product/smoke-pepper');
  assert.equal(hostileData.status, 200);
  assert.ok(!hostileData.body.includes('<script>window.xss=1</script>'), 'HTML and hydration data must escape script delimiters');
  console.log(`Built SSR smoke passed: ${pages.length} storefront/account/admin pages render with security headers and distinct bootstrap nonces; real 404s, private transaction caching and variant prices verified.`);
} finally {
  delete globalThis[readerKey];
  delete globalThis[settingsReaderKey];
  await new Promise(resolve => server.close(resolve));
}
