# pikaanghana: search and Merchant Center

Account owner: the client’s chosen Google account. Use that account for Google Analytics, Search Console and Merchant Center; do not create properties in another signed-in Google account.

## What the website publishes

- Canonical website: `https://pikaanghana.com`.
- Search sitemap: `https://pikaanghana.com/sitemap.xml`. It includes public information pages and every ACTIVE product with an active option, includes product images, and splits large catalogs automatically. Product variant URLs canonicalize to the parent product.
- Google Merchant XML feed: `https://pikaanghana.com/merchant-feed.xml`. Schedule a daily fetch in Merchant Center, then refresh after significant stock or pricing updates. Items use stable variant IDs, `?variant=` landing pages, public product photos and current available inventory. Disabled options and draft/archived products are excluded. Out-of-stock options remain explicitly out of stock.
- Private feed diagnostics: Admin → Analytics. Resolve errors before expecting items to appear; warnings need review. A reachable feed is not Google approval or proof that products are visible.
- Product schema is server rendered with variant offers and breadcrumbs. No sample ratings, invented GTINs, MPNs, certifications, shipping promises or unsupported return guarantees are supplied.

Catalog prices are stored in **INR major units before GST**, not paise. Search product offers, feed prices and storefront product prices include the configured GST rate. Cart and checkout show the underlying subtotal and GST breakdown; shipping and applicable discounts are calculated at checkout. Do not divide catalog prices by 100.

The live catalog was empty when this work was prepared. Publish genuine products with usable photos before submitting a feed for review. Demonstration products are not submitted to Google and no longer appear in the initial HTML of an empty live catalog.

## Product data to complete

For each actual product, enter an accurate name, description, category, brand, image, garment sizes, colours, fabric, price, tax rate and stock. Images must be publicly crawlable, show the actual product and satisfy Google's image quality requirements; URL validation cannot establish image quality or ownership. The feed checks URL syntax/public hosts but cannot guarantee a remote server will allow Google to fetch every image.

Use manufacturer-assigned identifiers if present. A shop SKU is not automatically an MPN. Single-option products can use `GTIN` / `MPN` specifications; for several options use specifications keyed as `GTIN:<option SKU>` / `MPN:<option SKU>`. Only enter `Identifier exists = no` when the manufacturer has not assigned identifiers, never merely because they are unknown. Feed warnings explain missing information without inventing it.

In Merchant Center, verify/claim `pikaanghana.com`, provide the real business address and contact information, configure India/INR, delivery charges and transit times that match checkout, and link the published return/refund policy. Confirm that the published clothing return policy matches the client’s approved terms. Complete Google's business checks and review product diagnostics. Do not enter a fabricated address, GST number, customer service number or delivery promise. Free listings and Shopping ads are separate; creating this feed does not start paid ads.

Submit the sitemap in Search Console using the same owner account. Inspect the homepage and an actual product URL after publication, then check Product/Merchant listings reports and crawling errors. Search indexing and product visibility are decided by Google and are not guaranteed by metadata or a sitemap.

## Keyword and content map

These are specific content targets, **not measured search volumes, ranking promises or a claim of keyword exclusivity**. Product examples come from the project's catalog templates and must be used only when the corresponding real product is published.

| Page or actual product | Primary intent | Distinct supporting phrases |
| --- | --- | --- |
| Homepage | women’s clothing online | pikaanghana; everyday clothing for women |
| Shop | shop women’s clothing | kurtas and sets; sarees; dresses; co-ords |
| Kurta or set | cotton kurta sets for women | garment fit; available sizes and colours |
| Saree | sarees online | verified fabric; drape; dimensions |
| Dress | women’s dresses online | midi dresses; wrap dresses; garment measurements |
| Co-ord set | women’s co-ord sets | two-piece outfits; linen-blend sets when verified |

Use relevant phrases naturally in the title and description of actual garments. Describe verified fabric composition, fit, size measurements, colours, care instructions and included pieces. Publish supplied product photographs and accurate stock. Sample garments remain excluded from discovery feeds until replaced with actual retail products.
