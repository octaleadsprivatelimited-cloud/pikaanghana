import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { middleware } from '../.output/server/index.mjs';
import { defaultStorefrontConfig } from '../commerce-api/dist/src/storefront-config.js';
import { blankStoreTheme } from '../commerce-api/dist/src/store-theme-contract.js';

// Exercise the actual compiled SSR bundle while no API is listening at PORT.
// This reproduces hosted environments where same-process loopback fetch fails.
process.env.PORT = '9';
process.env.APP_URL = 'https://pikaanghana.com';
let catalog = [];
let collections = [];
globalThis[Symbol.for('pikaanghana.publicCollectionsReader')] = async () => collections;
const readerKey = Symbol.for('pikaanghana.publicCatalogReader');
globalThis[readerKey] = () => catalog;
const settingsReaderKey = Symbol.for('pikaanghana.publicStorefrontReader');
let storefrontSettings = { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 62, freeShippingThreshold: 800 };
globalThis[settingsReaderKey] = async () => storefrontSettings;
const themeReaderKey = Symbol.for('pikaanghana.publicStoreThemeReader');
let theme = null;
globalThis[themeReaderKey] = async () => theme;
let styleImages = [];
globalThis[Symbol.for('pikaanghana.publicStyleImagesReader')] = async () => ({ images: styleImages });
let heroSlides = [];
globalThis[Symbol.for('pikaanghana.publicHeroSlidesReader')] = async () => ({ slides: heroSlides });
const contentReaderKey = Symbol.for('pikaanghana.publicContentPageReader');
globalThis[contentReaderKey] = async slug => slug === 'local-cms-fixture' ? {
  slug, title: 'Published story', seoTitle: 'A published fixture for search', seoDescription: 'Storefront content from the saved public version.',
  body: 'First paragraph.\n\nSecond paragraph.', publishedAt: '2026-12-20T10:00:00.000Z',
} : null;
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
    '/collections', '/pages/local-cms-fixture', '/pages/about', '/pages/faq',
    ...['overview', 'products', 'orders', 'customers', 'returns', 'support', 'inventory', 'payments', 'invoicing', 'shipping', 'marketing', 'content', 'analytics', 'integrations', 'settings'].map(section => `/admin/${section}`)];
  for (const path of pages) {
    const response = await request(path);
    assert.equal(response.status, 200, `${path} must render without loopback API access`);
    if (path === '/collections') {
      assert.match(response.body, /class="collection-intro"/);
      assert.match(response.body, /New collections are on the way/);
      collections = [{ slug: 'summer-edit', title: 'Summer edit' }];
      const published = await request(path);
      assert.equal(published.status, 200);
      assert.match(published.body, /href="\/collections\/summer-edit"/);
      assert.doesNotMatch(published.body, /New collections are on the way/);
      collections = [];
    }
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
  const brands = [...home.body.matchAll(/<a\b[^>]*class="brand(?: [^"]*)?"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.ok(brands.length >= 2, 'render the header and footer branding');
  for (const brand of brands) {
    assert.ok(brand[1].includes('pikaanghana') && !/<(?:img|i)\b/.test(brand[1]), 'default page branding must show the name without the P badge');
  }
  const heroEnd = home.body.indexOf('</section>', home.body.indexOf('class="hero home-hero"'));
  const afterHero = home.body.slice(heroEnd + '</section>'.length).match(/<section\b([^>]*)>/)?.[1];
  assert.ok(afterHero?.includes('id="new"'), 'home favourites must immediately follow the hero');
  assert.ok(!home.body.includes('pikaanghana favourites') && !home.body.includes('Pure, aromatic and full of flavour.'), 'removed product headings must not remain in rendered markup');
  assert.ok(home.body.includes('story story-compact'), 'render the clothing brand story');
  assert.ok(home.body.includes('₹62 delivery') && home.body.includes('₹800'), 'SSR must use saved delivery prices before hydration');
  const heroUrl = '/api/v1/storefront/hero-slides/042a87dd-9394-436a-829b-909095fa263b/image';
  heroSlides = [
    { id: '042a87dd-9394-436a-829b-909095fa263b', imageUrl: heroUrl, alt: 'Synthetic rose hero slide' },
    { id: '50e848b5-532c-46f9-9be6-a1c9a09ed5f4', imageUrl: '/api/v1/storefront/hero-slides/50e848b5-532c-46f9-9be6-a1c9a09ed5f4/image', alt: 'Synthetic second hero slide' },
  ];
  const styleUrl = '/api/v1/storefront/style-images/042a87dd-9394-436a-829b-909095fa263b/image';
  styleImages = [{ slot: 'sarees', imageUrl: styleUrl, id: '042a87dd-9394-436a-829b-909095fa263b', alt: 'Synthetic saree collection' }];
  const managedHero = await request('/');
  assert.ok(managedHero.body.includes(`src="${heroUrl}"`) && managedHero.body.includes('alt="Synthetic rose hero slide"'));
  assert.ok(managedHero.body.includes('Previous slide') && managedHero.body.includes('Next slide'));
  assert.ok(managedHero.body.includes(`src="${styleUrl}"`) && managedHero.body.includes('alt="Synthetic saree collection"'));
  styleImages = [];
  heroSlides = [];
  const removedHero = await request('/');
  assert.ok(!removedHero.body.includes(styleUrl));
  assert.ok(!removedHero.body.includes(heroUrl), 'fresh HTML should have no reference to the deleted slide');
  assert.ok(removedHero.body.includes('pikaanghana-fashion-hero.png'), 'fall back to the original homepage hero');
  storefrontSettings = { ...storefrontSettings, deliveryCharge: 89, freeShippingThreshold: 799 };
  const updatedShop = await request('/shop');
  assert.ok(!updatedShop.body.includes('<h1>Shop clothing</h1>'));
  assert.ok(updatedShop.body.includes('₹89 delivery') && updatedShop.body.includes('₹799'), 'fresh SSR must read the replacement policy');
  assert.ok(!updatedShop.body.includes('₹62 delivery') && !updatedShop.body.includes('₹999'), 'old shipping prices must not remain in rendered markup');
  const missing = await request('/product/not-a-real-product');
  assert.equal(missing.status, 404);
  assert.ok(missing.body.includes('We couldn’t find this page.'));
  const unknown = await request('/this-page-does-not-exist');
  assert.equal(unknown.status, 404);
  assert.ok(unknown.body.includes('Explore the shop'));
  assert.ok(unknown.body.includes('Page not found | pikaanghana'));
  assert.ok(unknown.body.includes('name="q"') && unknown.body.includes('action="/shop"'), '404 search must lead back to the real catalog');
  const unknownAdmin = await request('/admin/not-a-real-section');
  assert.equal(unknownAdmin.status, 404, 'unknown admin sections must not silently render the overview');
  assert.ok(unknownAdmin.body.includes('We couldn’t find this page.'));
  const story = await request('/pages/local-cms-fixture');
  assert.equal(story.status, 200);
  assert.match(story.body, /<title>A published fixture for search<\/title>/);
  assert.ok(story.body.includes('Published story') && story.body.includes('Second paragraph.'), 'CMS content must render before hydration');
  const draft = await request('/pages/local-cms-draft');
  assert.equal(draft.status, 404, 'unpublished content must return a real 404');
  assert.match(draft.body, /<meta\b[^>]*name="robots"[^>]*content="noindex,/);
  theme = {
    ...blankStoreTheme,
    header: [{ label: 'The edit', href: '/shop', groups: [
      { title: 'Clothing', links: [{ label: 'Shop clothing', href: '/shop' }] },
      { title: 'Store information', links: [{ label: 'Sizing questions', href: '/pages/faq' }] },
    ] }],
    footer: [{ title: 'Store help', links: [{ label: 'Contact us', href: '/contact' }] }],
    slides: [{
      image: '/images/desktop-fixture.png', mobileImage: '/images/mobile-fixture.png', alt: 'Local theme illustration',
      eyebrow: '', heading: 'The summer collection', body: '', link: null,
    }, {
      image: '/images/second-fixture.png', mobileImage: '', alt: 'Second theme illustration',
      eyebrow: '', heading: 'The evening collection', body: '', link: null,
    }],
    sections: [{ kind: 'html', id: 'theme-smoke', heading: 'About our fabrics', body: '<p><strong>Locally themed.</strong></p>',
      media: '', caption: '', link: null, selections: [] }],
    replaceDefaultHome: true,
    design: { ...blankStoreTheme.design, buttons: 'round', cart: 'stacked' },
  };
  const themedHome = await request('/');
  assert.equal(themedHome.status, 200);
  for (const value of ['The summer collection', '/images/mobile-fixture.png', 'Next slide',
    'theme-mega-menu', 'Store information', 'Store help', '<strong>Locally themed.</strong>']) {
    assert.ok(themedHome.body.includes(value), `published theme SSR rendering must include ${value}`);
  }
  assert.ok(!themedHome.body.includes('id="new"'), 'the published custom homepage can replace the built-in layout');
  const themedCart = await request('/cart');
  assert.match(themedCart.body, /data-theme-cart="stacked"/);
  assert.match(themedCart.body, /data-theme-buttons="round"/);
  assert.ok(themedCart.body.includes('Sizing questions'), 'the published menu is reused on internal pages');
  theme = null;
  assert.match((await request('/pages/about')).body, /About pikaanghana/);
  assert.match((await request('/pages/faq')).body, /How do I check a size/);
  const returnsPolicy = await request('/shipping-returns');
  assert.ok(returnsPolicy.body.includes('Shipping, returns and refunds'));
  assert.ok(!returnsPolicy.body.includes('Our no-refund policy'));
  assert.ok(returnsPolicy.body.includes('No change-of-mind returns or refunds'), 'keep the existing commercial restriction');
  assert.ok(returnsPolicy.body.includes('Pending refunds are still being processed') && returnsPolicy.body.includes('no reimbursement due'), 'explain refund processing and zero-due completion honestly');
  assert.ok(returnsPolicy.body.includes('tab=Returns') && returnsPolicy.body.includes('tab=Payments'), 'link the policy to the actual customer workspaces');
  const transaction = await request('/transaction/PG-smoke');
  assert.equal(transaction.status, 200);
  assert.ok(transaction.body.includes('noindex, nofollow'));
  assert.equal(transaction.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(transaction.headers['cache-control'], 'private, no-store');
  catalog = [{
    id: 'smoke-kurta', name: 'Smoke test kurta', category: 'Kurtas & sets', description: 'A local smoke-test fixture only.', status: 'ACTIVE', taxRate: 5,
    media: [{ type: 'IMAGE', url: '/uploads/kurta.jpg', alt: 'Kurta', position: 0 }],
    variants: [
      { id: 'kurta-s', sku: 'PG-KUR-S', title: 'S', price: 129, mrp: 149, stock: 5, reserved: 0, attributes: { Size: 'S' } },
      { id: 'kurta-m', sku: 'PG-KUR-M', title: 'M', price: 279.5, mrp: 299, stock: 3, reserved: 0, attributes: { Size: 'M' } },
    ],
  }];
  const product = await request('/product/smoke-kurta?variant=kurta-m');
  assert.equal(product.status, 200);
  assert.match(product.body, /detail-price[^>]*>₹293\.48/);
  assert.ok(product.body.includes('"price":"293.48"'));
  assert.ok(product.body.includes('variant=kurta-m'));
  const retiredEndpoint = await request('/_server/removed?payload=%3Cscript%3Ewindow.xss%3D1%3C%2Fscript%3E');
  assert.equal(retiredEndpoint.status, 404, 'retired Start server-function URLs must never execute');
  assert.ok(!retiredEndpoint.body.includes('<script>window.xss=1</script>'));
  catalog[0].name = '</script><script>window.xss=1</script>';
  const hostileData = await request('/product/smoke-kurta');
  assert.equal(hostileData.status, 200);
  assert.ok(!hostileData.body.includes('<script>window.xss=1</script>'), 'HTML and hydration data must escape script delimiters');
  console.log(`Built SSR smoke passed: ${pages.length} storefront/account/admin pages render with security headers and distinct bootstrap nonces; real 404s, private transaction caching and variant prices verified.`);
} finally {
  delete globalThis[readerKey];
  delete globalThis[settingsReaderKey];
  delete globalThis[contentReaderKey];
  await new Promise(resolve => server.close(resolve));
}
