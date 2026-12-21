# Shopify checklist coverage for pikaanghana

This inventory maps all 567 distinct requirements from Excel rows 2–568 in the **Feature Checklist** worksheet of `Shopify_Complete_Feature_Checklist.xlsx`. Row 1 is the header. The original workbook was left intact. Coverage comes from the current React/Express/Prisma/MySQL workspace, not the workbook's initial status text.

| Status | Rows | Meaning |
| --- | ---: | --- |
| Added | 423 | Implemented during checklist development. The row describes any limits on the supported workflow. |
| Existing | 103 | Matching workflow present in the repository. Live credentials and every optional variant of the row may still need verification. |
| Partial | 21 | Some requested behavior is present and the row describes the remaining gap. |
| Open | 0 | Requires additional local implementation. |
| Decision | 10 | Depends on a business or architecture decision, such as multi-store isolation, international markets and provider selection. |
| Provider | 8 | Needs a supported external integration or account setup to complete end-to-end. |
| Deferred | 2 | SMS or OTP authentication excluded by the user. |

The store uses one catalog and database, INR checkout, and a verified owner identity. Optional local staff, POS and wholesale use test fixtures. Country profiles cover storefront presentation. International checkout, tenant isolation and live payment integrations remain open.

The latest batch completed four more requirements within the local test scope. The inventory now records 526 complete, 39 remaining, and 2 deferred for SMS or OTP authentication. Rows with simulator or preview coverage identify that scope. Live providers, international checkout and multi-store isolation still need separate work.

Paths referenced by basename are in `commerce-api/src`, `commerce-api/tests`, `src/components/portal` or `src/lib`. Run `pnpm --dir commerce-api test:db` with the local database for the integration fixtures.

## Admin / Store Owner


### Dashboard

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 2 | Total sales, gross sales, net sales, revenue and profit overview | Core | Added | Analytics compares gross sales, net sales, verified receipts and merchandise gross profit, with missing historical cost identified. |
| 3 | Total orders by status | Core | Existing | Admin → Overview and Orders use current order counts and status summaries; see `admin-orders.ts` and `AdminPortal.tsx`. |
| 4 | Pending, fulfilled, cancelled and refunded order counts | Core | Existing | Admin → Overview and Orders use current order counts and status summaries; see `admin-orders.ts` and `AdminPortal.tsx`. |
| 5 | Total customers, new customers and returning customers | Core | Added | Overview shows registered customers, new accounts, first-time buyers and repeat buyers with defined India-time cohort dates. |
| 6 | Total products, active products, draft products and archived products | Core | Added | Overview shows durable product totals, active, draft and archived counts for catalog readers. |
| 7 | Low-stock and out-of-stock alerts | Core | Added | The role-filtered Overview lists low and out-of-stock variants against each SKU’s saved threshold. |
| 8 | Average order value (AOV) | Core | Added | Overview shows exact INR average order value before refunds for verified full captures and delivered COD orders across selected India-time dates. |
| 9 | Conversion rate, sessions and store visitors | Core | Added | Analytics counts consenting local browser visitors, sessions, conversion and checkout funnel stages using hashed identifiers. Production collection remains disabled. |
| 10 | Cart abandonment and checkout abandonment metrics | Core | Added | Analytics reports local cart and checkout abandonment after a full calendar day and checks for later completion within the same session. |
| 11 | Revenue by product, category, location and sales channel | Core | Added | The dated sales report groups verified revenue by item, category, city or recorded sales channel. |
| 12 | Daily, weekly, monthly and yearly sales graphs | Core | Added | Overview groups accepted sales by day, ISO-style Monday-start week, month or year with filters and charts. |
| 13 | Customer growth and order status graphs | Core | Added | Overview charts new customer registrations and the current order-status distribution by selected placement period. |
| 14 | Recent orders, customers and staff activities | Core | Added | Overview shows recent orders, registered customers and recorded staff activity with per-module permission checks. |
| 15 | Top-selling and low-performing products | Core | Added | Merchandise Performance ranks products with sales in either comparison period by units or gross merchandise in both directions. |
| 16 | Best-performing collections | Core | Added | Merchandise Performance ranks current catalog collections by units or gross merchandise, with prior-period comparisons. |
| 17 | Date-range filters and period comparisons | Core | Added | Analytics compares a selected range of up to 93 India-time order dates with the immediately preceding period of equal length. |
| 18 | Customizable dashboard widgets | Core | Added | Admins can choose dashboard widgets, save their personal layout and restore it on reload. |
| 19 | Notifications, alerts and quick actions | Core | Added | Overview offers permission-aware shortcuts, stock alerts and recent order, payment, customer, shipment, return and staff alerts. |

### Products

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 20 | Create, view, edit, duplicate, archive, restore and delete products | Core | Added | Admin Products can duplicate a draft with new SKUs and zero stock, restore archived products, and permanently delete unreferenced archived products without removing shared media files. |
| 21 | Publish and unpublish products | Core | Existing | Admin Products controls draft, active and archived status. Public catalog filters inactive items; `admin-product-editor.test.ts`, `catalog-freshness.test.ts`. |
| 22 | Draft, active and archived product statuses | Core | Existing | Admin Products controls draft, active and archived status. Public catalog filters inactive items; `admin-product-editor.test.ts`, `catalog-freshness.test.ts`. |
| 23 | Product title, description and rich-text editor | Core | Added | The product editor publishes descriptions with headings, lists, emphasis and safe links. Product details render the same formatting without raw HTML. |
| 24 | Product images, galleries, videos and 3D media | Core | Added | Product galleries combine shared and variant images, optimized image uploads, directly linked MP4/WebM video, and an interactive viewer for store-hosted untextured OBJ assets. |
| 25 | Image ordering, alt text and media library | Core | Added | Staff can order media, edit image alt text, assign media to variants, and reuse existing images from the searchable product media library. |
| 26 | Product category, type, vendor/brand and tags | Core | Added | The editor stores category, brand/vendor, product type and searchable tags. Product type and tags can be managed independently of variant options. |
| 27 | Product handle, SEO URL and page template | Core | Added | Staff control product handles, SEO title and description, and product detail layout. Canonical URLs follow the published handle. |
| 28 | Product metafields and custom attributes | Core | Added | Staff manage custom specifications and typed public product metafields, which appear with product details when populated. |
| 29 | Related, complementary and frequently-bought-together products | Core | Added | Staff can curate related, complementary and frequently bought together lists. The storefront resolves only visible products and uses category recommendations where appropriate. |
| 30 | Sales-channel availability and scheduled publishing | Core | Added | Staff control online availability and schedule publication. Search, sitemap, collections, cart and checkout use the same storefront visibility rule. Manual order staff can still access active offline products. |
| 31 | Bulk product editing and bulk actions | Core | Added | Catalog CSV edits supported fields and variants in bulk. Admin Products can publish, move to draft, or archive up to 25 selected products in one revision-checked transaction. |
| 32 | Product CSV import and export | Core | Added | Admin Products → Catalog CSV; permission-checked filtered export, import preview and atomic apply in the pikaanghana format; `catalog-csv.test.ts`. Inventory/media changes stay in their existing editors. |
| 33 | Selling price and compare-at price | Core | Existing | Product and variant price/compare-at fields, options and per-variant stock/media; price-with-tax storefront and net/tax checkout breakdown. `admin-product-editor.test.ts`, `commerce-analytics.test.ts`. |
| 34 | Cost per item, gross margin and profit calculation | Core | Added | The variant editor preserves unit cost and shows current per-unit gross margin and profit before discounts, tax and fees. Historical COGS is separate. |
| 35 | Retail and wholesale pricing | Core | Added | Wholesale buyers see retail reference prices and their applicable wholesale tier in the local account. Quotes and purchase orders store the verified wholesale amounts. |
| 36 | Customer-group pricing and volume pricing | Core | Added | Merchant rules target companies or customer groups and apply volume tiers after quantities are combined, including bundle components. |
| 37 | Scheduled and regional pricing | Core | Added | The pricing workspace supports optional time windows and company-state pricing. Quotes are revalidated when submitted. |
| 38 | Currency-specific pricing | Core | Added | Owner saves independent local USD, EUR and GBP display prices per SKU. Product cards and details show the chosen price alongside INR. Checkout and refunds are processed in INR. |
| 39 | Tax-inclusive and tax-exclusive price display | Core | Existing | Product and variant price/compare-at fields, options and per-variant stock/media; price-with-tax storefront and net/tax checkout breakdown. `admin-product-editor.test.ts`, `commerce-analytics.test.ts`. |
| 40 | Create and manage size, color, material, weight and custom variants | Core | Existing | Product and variant price/compare-at fields, options and per-variant stock/media; price-with-tax storefront and net/tax checkout breakdown. `admin-product-editor.test.ts`, `commerce-analytics.test.ts`. |
| 41 | Variant-specific SKU and barcode | Core | Added | Variants support a unique barcode alongside SKU, editable in Admin Products and searchable in Inventory. |
| 42 | Variant-specific price, image and inventory | Core | Existing | Product and variant price/compare-at fields, options and per-variant stock/media; price-with-tax storefront and net/tax checkout breakdown. `admin-product-editor.test.ts`, `commerce-analytics.test.ts`. |
| 43 | Variant availability, weight, dimensions and shipping settings | Core | Added | Delivery profiles use variant weight and dimensions with package presets to calculate chargeable weight. |
| 44 | Bulk variant editing and variant deletion | Core | Added | Admin Products bulk edits variant prices and stock metadata and can delete unused inactive variants after checking protected references. |

### Inventory

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 45 | Track on-hand, available, committed, reserved and incoming quantities | Core | Added | Warehouses show on-hand, available, reserved, committed and incoming balances. The online store draws stock from the primary site. |
| 46 | Stock-in, stock-out and manual adjustments | Core | Existing | Admin Inventory supports audited stock adjustments and movement history; `inventory-lifecycle.test.ts`, `mysql-commerce.test.ts`. |
| 47 | Low-stock thresholds and out-of-stock alerts | Core | Added | Inventory has revision-checked adjustable thresholds, flags low and zero available stock, and feeds permission-filtered Overview alerts. |
| 48 | Continue selling when out of stock setting | Core | Partial | Retail and wholesale support capped per-SKU backorder requests. Retail conversion uses regular checkout once stock is available. A SKU with tracking turned off can be sold online at zero stock. Continuing to sell a tracked SKU beyond its available quantity remains open. |
| 49 | Enable/disable inventory tracking | Core | Added | Authorized staff can switch eligible retail SKUs between tracked and untracked. Each order line snapshots its mode through checkout, capture, cancellation and return inspection. Warehouse, POS, wholesale and stock-backed replacements require tracked stock. |
| 50 | Multiple warehouses and store locations | Core | Added | Add physical warehouses and stores, track separate balances and assign local staff. The primary site supports online fulfilment. |
| 51 | Inventory transfers between locations | Core | Added | Dispatch, receive or return transferred stock against a durable, retry-safe movement record. |
| 52 | Stock adjustment history and audit | Core | Existing | Admin Inventory supports audited stock adjustments and movement history; `inventory-lifecycle.test.ts`, `mysql-commerce.test.ts`. |
| 53 | Stock counts and discrepancy handling | Core | Added | Inventory records physical counts with counted stock and variance, protects reserved quantities, and audits each adjustment. |
| 54 | Barcode and SKU management | Core | Added | Staff can edit and find variants by SKU or unique barcode from Products and Inventory. |
| 55 | Purchase orders and supplier details | Core | Added | Maintain supplier records and purchase orders with partial receipt and cancellation of open quantities. |
| 56 | Inventory valuation and inventory reports | Core | Added | Inventory reports current stock value in exact INR paise, separates missing cost data, and supports filtered CSV exports. |

### Catalog

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 57 | Create, edit, delete and reorder collections | Core | Added | Admin Products creates, edits, deletes and reorders managed collections. Deletion checks saved dependencies. |
| 58 | Manual and automated collections | Core | Added | Collections support manually ordered products or automatic rules based on category, brand, name and stock. |
| 59 | Collection title, description, image and SEO | Core | Added | Collections support title, description, image and SEO metadata backed by public collection pages. |
| 60 | Collection URL/handle and visibility | Core | Added | Collection handles are unique and public reads check publication status. Unavailable handles return a storefront 404. |
| 61 | Collection conditions and product assignment | Core | Added | Admin Collections supports explicit product assignments and rules with all/any matching. Public membership includes published merchandise. |
| 62 | Featured collections and scheduled publishing | Core | Added | Staff can feature collections on the storefront and schedule their public visibility. |
| 63 | Nested categories and category hierarchy | Core | Added | Admin category hierarchy supports nested categories with cycle and depth guards. Storefront links show public branches. |
| 64 | Category-specific attributes and filters | Core | Added | Staff choose category-specific specification and variant-option filters. The shop combines variant filters on the same variant. |
| 65 | Bulk collection management | Core | Added | Staff can apply publish, draft, featured and ordering changes to up to 25 collections in a revision-checked transaction. |

### Orders

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 66 | All, new, unfulfilled, partially fulfilled, fulfilled, unpaid, partially paid, cancelled, refunded and archived order views | Core | Added | Admin Orders offers all, active, new and archived views, plus payment, refund and partial or complete dispatch filters. |
| 67 | Search, filter and sort orders | Core | Added | Admin Orders searches by order reference, contact, product name or SKU. Filter by status, archive state, exact tag and placement dates in India time, with newest/oldest sort. |
| 68 | Filter by date, status, payment, fulfillment, customer and sales channel | Core | Added | Filter orders by India-time dates, status, payment, dispatch progress, customer, channel, tag and archive state. The channel filter includes Unknown for orders without reliable stored attribution. |
| 69 | Order number, customer details, billing and shipping addresses | Core | Existing | Order and line totals, billing/shipping snapshots, shipments and payment states are stored. Full/partial provider refunds use amount checks and idempotency; `mysql-commerce-wiring.test.ts`, `backend-state-regressions.test.ts`. |
| 70 | Line items, variants, quantities and price breakdown | Core | Existing | Order and line totals, billing/shipping snapshots, shipments and payment states are stored. Full/partial provider refunds use amount checks and idempotency; `mysql-commerce-wiring.test.ts`, `backend-state-regressions.test.ts`. |
| 71 | Discount, tax and shipping breakdown | Core | Existing | Order and line totals, billing/shipping snapshots, shipments and payment states are stored. Full/partial provider refunds use amount checks and idempotency; `mysql-commerce-wiring.test.ts`, `backend-state-regressions.test.ts`. |
| 72 | Payment and fulfillment status | Core | Existing | Order and line totals, billing/shipping snapshots, shipments and payment states are stored. Full/partial provider refunds use amount checks and idempotency; `mysql-commerce-wiring.test.ts`, `backend-state-regressions.test.ts`. |
| 73 | Order timeline, tags, internal notes and customer-visible notes | Core | Added | Admin Orders shows the timeline, searchable tags, an internal note, and a separate note shown only to the signed-in buyer. Revision checks prevent stale edits. |
| 74 | Order metafields and custom fields | Core | Added | Admin Orders supports up to eight staff-only name/value fields with optimistic revision checks. Fields are removed when the customer deletes their account. |
| 75 | Create manual orders and draft orders | Core | Added | Admin Orders saves revisioned drafts and converts a freshly reviewed quote to a confirmed COD order with durable stock and one confirmation. Uses manual delivery. |
| 76 | Edit orders and line items | Core | Added | Preview and apply revision-checked edits to eligible unshipped INR COD orders. Stock, snapshots and audit records commit together. |
| 77 | Add/remove products and change quantities | Core | Added | Add or remove variants and change quantities on eligible placed orders with transactional inventory checks. |
| 78 | Apply/remove discounts and edit shipping/customer details | Core | Added | Change eligible order contact and billing/shipping details, or override discounts with permission. Account identity and payment history are preserved. |
| 79 | Change shipping method | Core | Added | Switch an eligible unshipped order between valid local delivery services using a fresh quote. |
| 80 | Add tracking number | Core | Existing | Order and line totals, billing/shipping snapshots, shipments and payment states are stored. Full/partial provider refunds use amount checks and idempotency; `mysql-commerce-wiring.test.ts`, `backend-state-regressions.test.ts`. |
| 81 | Fulfill, partially fulfill and split fulfillment | Core | Added | Admin Orders and Shipping support line allocations and milestones for up to 20 manual parcels. The order is delivered once every item arrives. Whole-order carrier dispatch remains separate. |
| 82 | Cancel, duplicate, archive and unarchive orders | Core | Added | Admins can cancel eligible orders, copy eligible product lines to a draft, archive completed orders and restore them. Copying leaves customer details blank and reprices the draft. |
| 83 | Print/download/send invoices | Core | Added | Customers and staff can download and print invoices. Staff can request an email with the invoice PDF attached. Development saves a private preview for local inspection. |
| 84 | Send/resend order confirmations and notifications | Core | Added | Order and lifecycle confirmations use the transactional email queue. Staff can request a fresh confirmation from the order workspace with retry protection and an audit trail. Development saves a private preview. |
| 85 | Full and partial refunds | Core | Existing | Order and line totals, billing/shipping snapshots, shipments and payment states are stored. Full/partial provider refunds use amount checks and idempotency; `mysql-commerce-wiring.test.ts`, `backend-state-regressions.test.ts`. |
| 86 | Restock refunded items | Core | Added | Staff inspect refunded return lines and record damaged and sellable quantities. Only sellable units increase inventory, once. |
| 87 | Bulk order actions and order export | Core | Added | Bulk-select orders to archive, restore, start processing or pack. The workspace shows per-order results and permissioned CSV export. |

### Returns

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 88 | Customer return requests and admin-created returns | Core | Added | Customers and staff can create returns using the same eligibility and quantity checks. Admin creation supports guest orders, exact reference lookup, and idempotent retries. |
| 89 | Return approval, rejection and reason codes | Core | Added | Staff manage configurable reason codes and labels. Customer and staff return forms use active options and preserve the selected label and code with the request. Approval, rejection and receipt stay available. |
| 90 | Return policies and eligibility windows | Core | Added | Online return policy saves a configurable India-time deadline per new order. The clock starts after final delivery. Staff can record a reviewed submission with an audit note after expiry. |
| 91 | Return labels and return tracking | Core | Added | Issue a private synthetic barcode label for an approved return and track ordered carrier scans. This is local test postage. |
| 92 | Confirm returned goods received | Core | Existing | Admin return receipt gates linked refunds. COD external reimbursement and zero-due completion have separate audited flows; `mysql-commerce-wiring.test.ts`. |
| 93 | Refund after return inspection | Core | Existing | Admin return receipt gates linked refunds. COD external reimbursement and zero-due completion have separate audited flows; `mysql-commerce-wiring.test.ts`. |
| 94 | Exchange requests and replacement product selection | Core | Added | Customer and admin return forms can select one replacement variant of the same product. Approval reserves stock. Receipt precedes replacement dispatch and delivery tracking. |
| 95 | Exchange price difference and shipping handling | Core | Added | Approval stores INR return credit, replacement value and the store-paid delivery cost. Dispatch confirms any external price-difference settlement and records carrier tracking. No gateway movement is initiated. |
| 96 | Return status tracking and return reports | Core | Added | Customer Account shows return status. Admin Returns shows and exports aggregate status counts with an inclusive India-time request date filter. |

### Customers

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 97 | Customer directory and customer search | Core | Existing | Admin Customers directory, detail and order summaries use durable paginated records; `admin-commerce-wiring.test.ts`. |
| 98 | Create, edit, delete and merge customer records | Core | Added | Staff can create and edit customer records and safely merge or remove eligible unclaimed records. Verified identities use account verification and keep their order history. |
| 99 | Customer profile and contact details | Core | Existing | Admin Customers directory, detail and order summaries use durable paginated records; `admin-commerce-wiring.test.ts`. |
| 100 | Multiple addresses, billing and shipping addresses | Core | Added | Customers manage multiple addresses and separately set billing and delivery defaults. Checkout honors both defaults and permits a different address. |
| 101 | Order history, total orders and total spending | Core | Existing | Admin Customers directory, detail and order summaries use durable paginated records; `admin-commerce-wiring.test.ts`. |
| 102 | Average spending and customer lifetime value | Core | Added | Customer records show average order value and realized lifetime spend using verified payment or delivered COD evidence and recorded refunds. |
| 103 | First and last order dates | Core | Existing | Admin Customers directory, detail and order summaries use durable paginated records; `admin-commerce-wiring.test.ts`. |
| 104 | Customer tags, notes and metafields | Core | Added | Staff maintain private tags, notes and structured metafields on customer records. |
| 105 | Customer segments and groups | Core | Added | Staff can save and reuse dynamic customer groups and filter the customer workspace by group. |
| 106 | New, returning, high-value, inactive and abandoned-cart segments | Core | Added | Customer segments cover new, returning, high-value, inactive and abandoned-cart shoppers using local commerce activity. |
| 107 | Wholesale customer classification | Core | Added | Owners assign verified customer accounts to wholesale companies with a customer group. Access follows current company membership. |
| 108 | Email, SMS and marketing consent status | Core | Added | Account preferences record email marketing, verified-email newsletter and promotional SMS consent explicitly. SMS delivery and sign-in remain deferred. |
| 109 | Account activation and suspension | Core | Added | Staff can suspend and reactivate customers. Suspension revokes sessions, and reactivation allows a fresh sign-in. |
| 110 | Bulk customer import and export | Core | Added | Customer CSV supports an audited export and preview-bound, transactional import matched by email. |
| 111 | Customer data export, correction and deletion requests | Core | Added | Account → Profile settings supports self-service edits and a private account JSON download; existing identity-confirmed deletion stays in place. `customer-profile.test.ts`. Storewide compliance request tooling remains separate. |

### Discounts

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 112 | Percentage and fixed-amount discounts | Core | Existing | Admin Coupons configures percentage, fixed and delivery discounts, caps, codes, dates and usage. Server validates bag, quote and order; guest usage follows global limits. `coupon-products.test.ts`, `coupon-persistence.test.ts`. |
| 113 | Free-shipping discounts | Core | Existing | Admin Coupons configures percentage, fixed and delivery discounts, caps, codes, dates and usage. Server validates bag, quote and order; guest usage follows global limits. `coupon-products.test.ts`, `coupon-persistence.test.ts`. |
| 114 | Buy X Get Y discounts | Core | Added | Buy X Get Y supports quantity thresholds, percentage rewards and an optional cycle cap. Rewards use the cheapest eligible units in the bag. |
| 115 | Product, collection and order-level discounts | Core | Added | Staff can target eligible products, published managed collections, or the order with a coupon. Bag, quote and durable checkout enforce the scope. |
| 116 | Customer-specific and customer-group discounts | Core | Added | Coupons can target signed-in accounts and customer tags with eligibility rechecked at order creation. |
| 117 | First-order discounts | Core | Added | First-order coupons use the signed-in account’s prior order record and serialize concurrent placement across different codes. |
| 118 | Minimum purchase and minimum quantity requirements | Core | Added | Admin Coupons sets minimum subtotal and minimum quantity for eligible items. Bag, quote and durable checkout all enforce those rules. |
| 119 | Maximum discount limits | Core | Existing | Admin Coupons configures percentage, fixed and delivery discounts, caps, codes, dates and usage. Server validates bag, quote and order; guest usage follows global limits. `coupon-products.test.ts`, `coupon-persistence.test.ts`. |
| 120 | Coupon code generation and manual coupon creation | Core | Existing | Admin Coupons configures percentage, fixed and delivery discounts, caps, codes, dates and usage. Server validates bag, quote and order; guest usage follows global limits. `coupon-products.test.ts`, `coupon-persistence.test.ts`. |
| 121 | Automatic discounts | Core | Added | Admin schedules product-scoped percentage, fixed-amount and free-delivery offers. Checkout reapplies the winning rule and validates eligibility at placement. |
| 122 | Discount combination rules | Core | Added | Admin controls the combination of one typed code with one automatic offer. Rule settings also control online payment discounts, and per-line allocations cap stacked savings. |
| 123 | Start/end dates and scheduled activation | Core | Existing | Admin Coupons configures percentage, fixed and delivery discounts, caps, codes, dates and usage. Server validates bag, quote and order; guest usage follows global limits. `coupon-products.test.ts`, `coupon-persistence.test.ts`. |
| 124 | Usage limits and one-use-per-customer restrictions | Core | Existing | Admin Coupons configures percentage, fixed and delivery discounts, caps, codes, dates and usage. Server validates bag, quote and order; guest usage follows global limits. `coupon-products.test.ts`, `coupon-persistence.test.ts`. |
| 125 | Bulk coupon generation | Core | Added | Admin Coupons generates retry-safe batches with audited issuance and atomic collision handling. |
| 126 | Discount performance analytics | Core | Added | Admin Coupons reports per-code order counts, stored coupon discounts and free-delivery usage by placement date in India time. Legacy gaps are surfaced. |

### Payments

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 127 | Configure payment gateways and payment methods | Core | Existing | Integrations and Payments expose configured methods, payment status/history and refunds. Cashfree/reconciliation and webhook fixtures cover local flows. |
| 128 | Razorpay, Cashfree, PayU, Stripe and PayPal integrations where available | Core | Provider | Cashfree/COD and a legacy Razorpay adapter exist. Local statement matching supports Cashfree and Razorpay. Live configuration and other gateways need provider setup. |
| 129 | UPI, cards, net banking, wallets, COD and bank transfer | Core | Added | Local checkout simulates UPI, cards, net banking and wallets with supplied test instruments alongside existing COD and manual bank transfer. Live gateway enrolment remains separate. |
| 130 | Manual payment methods | Core | Added | Local bank-transfer checkout reserves stock until staff allocate the exact imported bank credit. Each receipt can be used once. |
| 131 | Automatic and manual payment capture | Core | Added | The opt-in local simulator supports automatic capture and explicit staff capture with order stock, access controls and idempotent payment history. |
| 132 | Payment authorization, pending, success, failure and cancellation states | Core | Existing | Integrations and Payments expose configured methods, payment status/history and refunds. Cashfree/reconciliation and webhook fixtures cover local flows. |
| 133 | Full and partial refunds | Core | Existing | Integrations and Payments expose configured methods, payment status/history and refunds. Cashfree/reconciliation and webhook fixtures cover local flows. |
| 134 | Transaction history and gateway transaction IDs | Core | Existing | Integrations and Payments expose configured methods, payment status/history and refunds. Cashfree/reconciliation and webhook fixtures cover local flows. |
| 135 | Payment reconciliation and settlement tracking | Core | Added | Staff reconcile local gateway settlements, bank evidence and COD remittances. Alternate-reference matching checks amount and dates and records the decision. |
| 136 | COD verification, confirmation and fees | Core | Added | Set a COD fee or require a recorded customer-contact check before fulfilment. Both are saved on the order. |
| 137 | Fraud/risk review and payment dispute tracking | Core | Added | Local risk rules flag orders. Staff record gateway and COD dispute evidence, deadlines and resolutions. Live provider synchronization remains separate. |
| 138 | Payment reports | Core | Added | Admin Payments provides order payment activity reports and separate date/type/status settlement reporting with bank evidence, reviews, discrepancies and CSV export. |

### Shipping

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 139 | Shipping zones by country, state, city and PIN code | Core | Added | India delivery zones match configured country, state, city and PIN-prefix qualifiers. |
| 140 | Flat-rate, free, weight-based, price-based and product-based rates | Core | Added | Rate rules support flat or free charges, subtotal tiers, chargeable weight bands and product profiles. |
| 141 | Shipping profiles and multiple shipping rates | Core | Added | Variant profiles and regional rules produce multiple rates. Checkout verifies the chosen service before acceptance. |
| 142 | Express, standard, same-day and next-day delivery options | Core | Added | Configured services offer standard, express, same-day and next-day delivery with independent rates and estimates. |
| 143 | Local delivery and store pickup | Core | Added | Configure local delivery or named pickup locations with staff-ready and collected milestones. |
| 144 | Shipping restrictions and delivery estimates | Core | Added | Manual PIN zones control serviceability, delivery estimate and COD. Quote and final checkout enforce the same policy; configured courier quotes are also supported. |
| 145 | Package types, dimensions and weights | Core | Added | Reusable package presets include type, dimensions, tare weight and volumetric rating. |
| 146 | Shipping label generation | Core | Added | Staff print a 4 × 6 PDF label for a recorded whole shipment or split parcel, using saved destination and tracking details. Carrier label purchase remains separate. |
| 147 | Shipment creation, courier assignment and tracking numbers | Core | Existing | Admin Shipping dispatch and manual/courier tracking, milestones and transactional updates. `delivery-cycle.test.ts`, `manual-delivery.test.ts`, notification tests. |
| 148 | Delivery status and customer notifications | Core | Existing | Admin Shipping dispatch and manual/courier tracking, milestones and transactional updates. `delivery-cycle.test.ts`, `manual-delivery.test.ts`, notification tests. |
| 149 | Failed delivery, NDR and RTO management | Core | Added | Record delivery failures, retries and return-to-sender with event history. Stock and refunds require their own financial and inventory decisions. |
| 150 | Shipping reports | Core | Added | Admin Shipping shows latest delivery and exception stages with recorded checkout shipping charges, date filters and scoped CSV export. Courier costs remain separate. |
| 151 | Shiprocket integration | Core | Added | A simulated Shiprocket connection passed normal checkout rate quoting, the admin dispatch route, AWB assignment, webhook delivery and an idempotent retry. Live booking and pickup require merchant setup. |
| 152 | Delhivery integration | Core | Partial | Admin Integrations can preview PIN eligibility and estimated surface rates against a synthetic Delhivery response. Local tests cover exact PIN, prepaid/COD and unusable estimates. Live quotes, dispatch and tracking remain open. |
| 153 | Blue Dart integration | Core | Provider | Each carrier requires a supported production adapter and credentials; a configuration entry is not a working courier workflow. |
| 154 | DTDC integration | Core | Provider | Each carrier requires a supported production adapter and credentials; a configuration entry is not a working courier workflow. |
| 155 | Xpressbees integration | Core | Provider | Each carrier requires a supported production adapter and credentials; a configuration entry is not a working courier workflow. |
| 156 | Ecom Express integration | Core | Provider | Each carrier requires a supported production adapter and credentials; a configuration entry is not a working courier workflow. |
| 157 | India Post integration | Core | Provider | Each carrier requires a supported production adapter and credentials; a configuration entry is not a working courier workflow. |
| 158 | Multi-courier selection and rate comparison | Core | Added | Checkout compares configured local carriers and displays charge and transit for each eligible quote. |
| 159 | Automatic courier assignment | Core | Added | Merchant priority, tariff or delivery time selects the default eligible local courier. Staff can override it at dispatch. |

### CMS

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 160 | Homepage, header and footer management | Core | Added | Admin Content stores revision-checked drafts for homepage sections, header navigation and footer links. Publishing updates the storefront and server-rendered home. |
| 161 | Navigation menus, dropdowns and mega menus | Core | Added | Staff edit header links, grouped dropdowns and multi-column navigation panels. Mobile uses the same link hierarchy. |
| 162 | Announcement bars and promotional banners | Core | Existing | Marketing campaign settings render active announcements and promotional banners in the storefront; `promotions.test.ts`. |
| 163 | Hero banners and image sliders | Core | Added | Staff order hero slides and publish image and promotional copy with accessible playback and navigation controls. |
| 164 | Featured products, collections, testimonials and brand sections | Core | Added | Staff publish home rows for selected products, collections, testimonials and brand content. |
| 165 | Video, rich-text and custom HTML sections | Core | Added | The homepage supports direct-video sections with captions or transcript, formatted text, and custom HTML using an attribute-free allowlist of tags. |
| 166 | Drag-and-drop page builder and page templates | Core | Added | The page builder has reorderable content blocks, keyboard move controls and reusable page templates. Published blocks render on the storefront. |
| 167 | Create, edit, delete, schedule and publish pages | Core | Added | Admin Content and `/pages/:slug` support durable create/edit, isolated drafts, scheduled/public snapshots, archive and SEO. See `content-pages.test.ts` and built storefront smoke. |
| 168 | About, Contact, FAQ and policy pages | Core | Added | Public About and FAQ routes have built-in editable content, and footer navigation connects them to Contact and policies. CMS publication can override the defaults. |
| 169 | Blog posts, categories, tags, comments and scheduling | Core | Added | The local journal supports dated articles, categories, tags, scheduled publication and moderated comments. |
| 170 | Media/file library and image optimization | Core | Added | The theme image library stores reusable originals converted to optimized WebP and thumbnails, including dimensions and alt text. |
| 171 | Desktop/mobile preview | Core | Added | The authenticated theme editor previews the current unsaved home theme at desktop and mobile widths. |
| 172 | Draft/published workflow | Core | Added | Admin Content and `/pages/:slug` support durable create/edit, isolated drafts, scheduled/public snapshots, archive and SEO. See `content-pages.test.ts` and built storefront smoke. |
| 173 | Page SEO settings | Core | Added | Admin Content and `/pages/:slug` support durable create/edit, isolated drafts, scheduled/public snapshots, archive and SEO. See `content-pages.test.ts` and built storefront smoke. |

### Storefront Design

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 174 | Theme selection, installation, duplication, preview and publishing | Core | Added | Admin Content can install built-in theme presets, duplicate a theme, preview draft blocks and publish the selected theme locally. |
| 175 | Theme version management | Core | Added | Theme revisions record draft and published snapshots, show version history and restore a selected version into the draft. |
| 176 | Header/footer and navigation customization | Core | Added | Published theme settings control header navigation, grouped menus and footer links across storefront pages. |
| 177 | Typography, fonts, colors, buttons and layout settings | Core | Added | The theme editor publishes supported font choices, colors, button styles and page density across the storefront. |
| 178 | Product, collection, cart and search page design | Core | Added | The theme editor switches supported product, collection, bag and search layouts without changing their commerce behavior. |
| 179 | Responsive mobile and desktop layouts | Core | Existing | Storefront layouts include mobile navigation and responsive product/cart/checkout views. Representative browser and DOM checks are documented in QA. |
| 180 | Custom sections and blocks | Core | Added | Theme and content editors manage typed store sections and page blocks with preview and publication controls. |
| 181 | Theme code editor and custom CSS/JavaScript | Core | Partial | Theme code editor validates and versions CSS and declarative behavior. A disposable, network-disabled worker runs JavaScript against synthetic products and terminates runaway scripts. Storefront publishing of arbitrary JavaScript remains open. |
| 182 | Template and theme rollback/version history | Core | Added | Pages and themes expose version history with permission-checked restores and separate review/publish steps. |

### Marketing

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 183 | Marketing dashboard and campaign management | Core | Added | Marketing has a campaign workspace for planning, local previews, scheduling and activity. |
| 184 | Email, SMS and WhatsApp campaigns via integrations | Core | Partial | Campaigns support local email, SMS and WhatsApp templates, consent checks and private customer previews. Live transport providers and delivery receipts remain open. |
| 185 | Campaign scheduling and audience segmentation | Core | Added | Staff can schedule and pause campaigns, with documented eligible audience rules and verified recipient opt-in. |
| 186 | Email templates and performance analytics | Core | Added | Staff can preview templates and inspect simulated opens, attributed visits and confirmed order value in the local workspace. |
| 187 | Abandoned cart and checkout recovery | Core | Added | A local lifecycle job creates expiring links that recover the original signed-in customer's unchanged bag or checkout. |
| 188 | Welcome, order follow-up, reactivation and win-back campaigns | Core | Added | A scheduler creates local welcome, order follow-up, reactivation and win-back messages for eligible accounts. |
| 189 | Product launch and promotional campaigns | Core | Added | Staff can schedule launches against a published product and prepare promotional campaigns with shop destinations. |
| 190 | Referral and affiliate campaigns | Core | Added | Local referral rewards and signed affiliate attribution connect to campaign commission rates, return-window maturity, refund deductions and matching a recorded bank debit. |
| 191 | Influencer campaign tracking | Core | Added | Influencer partner labels link visits and confirmed order activity in the local campaign report. |
| 192 | Gift cards, loyalty points and reward programs | Core | Added | Configure a rewards program with purchase and referral points and gift-card redemption. Returned purchases reduce eligibility. |
| 193 | Social sharing and social commerce integrations | Core | Partial | Browser sharing and consent-gated attribution keep the selected variant link. The Meta catalog export provides product IDs, variant links, prices and availability for Facebook and Instagram. Live import, listing approval and selling remain open. |
| 194 | Meta/Facebook, Instagram, Google Merchant Center, Google Ads and TikTok tracking integrations | Core | Partial | Meta consent and the Merchant feed work locally. Chromium verified Google Ads, TikTok and Instagram campaign event samples after consent, with no vendor traffic. Live ad account onboarding and event delivery remain open. |
| 195 | UTM tracking and campaign attribution | Core | Added | Consenting visits create signed checkout attribution, which is saved to the order and reported against verified sales. |

### Analytics

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 196 | Sales, gross sales, net sales and profit reports | Core | Added | The sales report calculates gross sales, net sales, realized revenue and merchandise gross profit from dated evidence. |
| 197 | Tax, payment, refund and payout reports | Core | Added | Finance reports tax, captured payments, confirmed refunds, COD reimbursements and reconciled payouts by India dates. |
| 198 | Order, product and inventory reports | Core | Added | Dated order, product and inventory reporting includes item counts, recorded historical costs and current inventory availability. |
| 199 | Customer acquisition, retention and lifetime value reports | Core | Added | Customer and acquisition reports show new and returning buyers, cohorts and realized lifetime receipts through the report period. |
| 200 | Conversion, traffic and marketing reports | Core | Added | Consented traffic funnels pair with local campaign previews, attributable visits and verified order conversion. |
| 201 | Discount and shipping reports | Core | Added | The report offers discount and shipping breakdowns from confirmed order evidence. |
| 202 | Sales by location, channel, product, collection and customer | Core | Added | Staff can group sales by location, sales channel, product, category, current collection membership or customer. |
| 203 | Top-selling and low-performing product reports | Core | Added | Rank products active in either comparison period by original checkout item value or units, from most to least or least to most. |
| 204 | AOV and repeat purchase rate | Core | Added | Overview reports average verified order value and repeat-purchase rate for the selected period. |
| 205 | Cart abandonment and checkout funnel reports | Core | Added | Analytics reports local cart sessions, checkout sessions, conversions and mature abandonment from timestamped consented events. |
| 206 | Custom report builder and date comparisons | Core | Added | The report builder supports group selection, period comparison and saved local schedules. |
| 207 | CSV, Excel and PDF exports | Core | Added | Permissioned exports render CSV, Excel and PDF. Missing cost remains visibly unavailable in each format. |
| 208 | Scheduled report delivery | Core | Added | Scheduled jobs produce private local report artifacts that authorized staff can retrieve from Analytics. |

### Search & Discovery

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 209 | Storewide product search and autocomplete | Core | Existing | Store search and suggestions read the current catalog; `catalog-discovery.test.ts`, `catalog-freshness.test.ts`. |
| 210 | Predictive search and suggestions | Core | Existing | Store search and suggestions read the current catalog; `catalog-discovery.test.ts`, `catalog-freshness.test.ts`. |
| 211 | Search history and popular searches | Core | Added | Recent search history is tab-scoped. Popular searches rank consented and deduplicated published catalog matches over 30 days with an aggregate threshold. |
| 212 | Search analytics and no-results reporting | Core | Added | Analytics reports search sessions and sessions with zero results. It records event names without keeping the search terms. |
| 213 | Filters for price, category, brand, size, color, rating and availability | Core | Added | Shop combines price, category, brand, size, colour, approved-rating and availability filters. |
| 214 | Sorting by price, popularity, newest and best-selling | Core | Added | Shop offers price, newest, popular from the preceding 14 days of qualifying sales, and best-selling from the preceding 90 days. |
| 215 | Synonyms, search redirects and merchandising | Core | Added | Published-product pins, phrase synonyms and constrained store redirects are editable in Admin and consumed by storefront search. |
| 216 | No-results recommendations | Core | Added | Shop empty search results suggest published, available products, preferring the selected category. |

### Tax & Compliance

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 217 | Country/state tax configuration | Core | Added | Settings configure domestic Indian GST jurisdiction and the seller's origin state, with checkout evaluating the destination state. |
| 218 | GST configuration including CGST, SGST and IGST | Core | Added | Configured GST applies CGST and SGST to intrastate sales and IGST to interstate sales. Orders retain paise-accurate splits. |
| 219 | HSN codes and GSTIN details | Core | Existing | Product HSN, business GSTIN/legal contacts, policy pages and consent UI exist; `analytics-core.test.ts`, invoice and product fixture checks. |
| 220 | Tax-inclusive/exclusive pricing and product tax categories | Core | Added | Store settings configure tax-inclusive or exclusive pricing, HSN rates and product defaults. Published prices and checkout use the configured policy. |
| 221 | Customer tax exemptions | Core | Added | Authorized staff can assign a private customer exemption with evidence notes. Checkout and invoices retain the applicable exemption treatment. |
| 222 | Tax calculation and tax invoices | Core | Added | Checkout snapshots the GST breakdown and invoice identity. Staff and customers can download the transaction's fiscal invoice. |
| 223 | Credit notes, refund documentation and invoice numbering | Core | Added | Authorized staff can issue immutable, numbered GST credit notes against documented refunds or COD reimbursements and download the private PDF. |
| 224 | Business legal details and policy pages | Core | Existing | Product HSN, business GSTIN/legal contacts, policy pages and consent UI exist; `analytics-core.test.ts`, invoice and product fixture checks. |
| 225 | Cookie consent and privacy management | Core | Existing | Product HSN, business GSTIN/legal contacts, policy pages and consent UI exist; `analytics-core.test.ts`, invoice and product fixture checks. |
| 226 | Audit records and compliance exports | Core | Added | A date-scoped compliance evidence package includes a SHA-256 manifest, pseudonymous references and export auditing. Evidence remains available for explicit retention review. |

### Settings

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 227 | Store name, logo, contact email, phone and address | Core | Existing | Admin Settings manages store name, logos, contact and legal business fields. `branding-assets.test.ts`. |
| 228 | Business details and legal identity | Core | Existing | Admin Settings manages store name, logos, contact and legal business fields. `branding-assets.test.ts`. |
| 229 | Primary/custom domains and subdomains | Core | Added | Local hosting supports a configurable primary name and explicit .localhost aliases. Tested canonical redirects and rejection of unknown names against a restored synthetic storefront. Public DNS and site verification were outside the local run. |
| 230 | SSL status/configuration | Core | Added | The local runner creates a short-lived certificate, reports its expiry and provides a temporary trust file. Tests check trust, hostname matching and HTTPS redirects. Public certificates are managed by the hosting provider. |
| 231 | Default currency and supported currencies | Core | Partial | Store owner can select a local display currency and set variant-specific USD, EUR or GBP prices. Base currency, checkout and settlement remain INR. |
| 232 | Timezone, language, date format and measurement units | Core | Added | Store owner saves a timezone, default supported language, date format and measurement units. Customers see the saved display settings and delivery input values retain canonical units. |
| 233 | Weight units and order numbering format | Core | Added | Product staff choose grams or kilograms for shipping-weight entry and display. Settings control the order number prefix, and delivery calculations retain canonical grams. |
| 234 | Product URL structure | Core | Existing | Product handles drive safe public URLs; `product-seo.test.ts`. |
| 235 | Checkout and customer account settings | Core | Added | Admin controls whether checkout requires a customer account. The storefront prompts for sign-in and the order endpoint enforces the policy. |
| 236 | Notification and email sender settings | Core | Added | Configure sender, reply-to and local staff notification channels. Email uses synthetic previews. |
| 237 | Shipping, payment, tax and legal settings | Core | Added | The local settings workspace covers delivery, payment, domestic GST and legal business details. Checkout records the accepted policy version and confirmed pricing. |
| 238 | Password protection and maintenance mode | Core | Added | Owner-only local access settings protect the storefront with a password or show a maintenance page. Signed visitor grants expire and changing settings invalidates prior grants. |
| 239 | Store activation/deactivation | Core | Added | Owners can close and reopen the local storefront. Catalog and checkout are blocked while closed and existing order tracking stays available. |

### Staff & Access

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 240 | Create, invite, edit, activate, suspend and delete staff accounts | Core | Added | Owner invites staff by verified Google identity, edits roles, suspends, reactivates or retires access and revokes sessions locally. |
| 241 | Staff profile, photo, email, phone, department and designation | Core | Added | Local staff profiles include a name, private photo, phone, department, designation and verified sign-in email. |
| 242 | Predefined and custom roles | Core | Added | Owner can assign predefined local roles or create roles from allowed permissions. |
| 243 | Granular module and action permissions | Core | Added | Local roles enforce stored module and action permissions on each request. |
| 244 | Read, create, edit, delete, approve and export permissions | Core | Added | Local roles configure read, create, edit, delete, approval and export permissions for supported modules. |
| 245 | Refund, discount and financial-data permissions | Core | Added | Owner can independently grant refunds, discounts, payment and settlement access, and financial exports. |
| 246 | Customer-data and product-management restrictions | Core | Added | Local API checks enforce customer and product restrictions for each saved staff role. |
| 247 | Store-level and location-level access | Core | Added | Staff have one store role and explicit location access. Warehouse movements, POS shifts, transactions and listing reads enforce assigned location access. |
| 248 | Record-level access controls | Core | Added | The local staff portal enforces record-level access for task-assigned orders and associated customer histories. Direct unassigned lookups are rejected. |
| 249 | Temporary access and permission expiry | Core | Added | Staff permission expiry takes effect during request authorization. Temporary access is controlled by the owner and existing sessions lose expired privileges. |
| 250 | Staff activity and login history | Core | Added | Staff see their own sign-ins and actions. The owner sees local sign-in outcomes and changes to staff access. |
| 251 | Device/session management and session revocation | Core | Added | Staff can list active devices and end a selected device family. Revocation invalidates rotated access and refresh credentials. |
| 252 | Two-factor authentication and password reset | Core | Added | Local staff use passkeys with Google or an explicitly enrolled secondary fixture password. The verified owner can stage single-use password reset links for test accounts. |
| 253 | Bulk staff import | Core | Added | The owner previews a bounded staff CSV and applies valid invitation and role assignments atomically with retry protection. |

### Notifications & Automation

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 254 | New order, payment received/failed and new customer alerts | Core | Added | Overview shows recent order, verified capture, failed payment attempt and new-customer alerts with per-module permissions. |
| 255 | Low-stock and out-of-stock alerts | Core | Added | Overview and Inventory show in-app low and out-of-stock alerts using staff-configured thresholds. |
| 256 | Return, refund, shipping and delivery alerts | Core | Added | Overview groups recent return, refund, shipment and delivery alerts under the relevant permissions. |
| 257 | Staff activity and admin alerts | Core | Added | Overview shows recent staff activity and permission-scoped staff and operational alert counts. |
| 258 | Email, SMS, WhatsApp, browser and push notifications | Core | Partial | Email and in-app notices work. Chromium verified account desktop notices after opt-in, with dispatch limited to an open customer portal and duplicates suppressed across tabs. Live WhatsApp, SMS and background push remain open. |
| 259 | Notification templates and preferences | Core | Added | Configure templates and preferences for staff inbox and synthetic email delivery. |
| 260 | Scheduling and event-triggered notifications | Core | Added | Configure daily India-time jobs and rules triggered by recorded store events. |
| 261 | Order, customer, inventory, payment and time-based triggers | Core | Added | Local workflows support order, customer, inventory, verified payment and daily time-based triggers. |
| 262 | Conditional workflows and approval steps | Core | Added | Conditional operation policies require a distinct reviewer and the exact submitted change before applying. |
| 263 | Workflow execution logs and failed-job retries | Core | Added | The local email console lists operation history and allows two audited, idempotent sample retries for a failed template. Original delivery evidence is retained. |

### Apps & Integrations

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 264 | App marketplace and install/uninstall lifecycle | Core | Added | The owner installs a preset or custom local app, manages its lifecycle and uninstalls it with immediate key and subscription revocation. |
| 265 | App configuration, permissions and billing | Core | Added | The owner changes app scopes and test plans and issues idempotent monthly test invoices. No billing provider is called. |
| 266 | API key creation, rotation and revocation | Core | Added | App keys are shown once, stored as digests, and can be created, rotated or revoked. Revoked keys fail immediately. |
| 267 | REST and GraphQL API access | Core | Added | Scoped local REST endpoints and a bounded, typed GraphQL catalog are available through app keys with rate and usage limits. |
| 268 | Webhook creation, event subscriptions, retries and delivery logs | Core | Added | Owners subscribe to commerce events and review actual delivery attempts, signatures and retry state. The local receiver writes receipts without network calls. |
| 269 | CRM, ERP and accounting integrations | Core | Added | Scoped, audited local feeds expose consenting synthetic CRM contacts, warehouse and retail ERP stock, and accounting CSV exports through separately authorized app keys. Named external systems require their own configuration. |
| 270 | Email marketing, WhatsApp, shipping and payment integrations | Core | Provider | Email adapter and parts of payments/shipping exist. Other channels and external systems require store-specific credentials and designed adapters. |
| 271 | Google Analytics 4 and Microsoft Clarity | Core | Added | GA4 and Clarity have isolated consent-gated local samples with an Admin Analytics preview. Revoke clears samples and synthetic mode makes zero provider requests. |
| 272 | Meta Pixel and Google Tag Manager | Core | Added | GTM has a consent-gated local sandbox with synthetic event debugging. Meta tracking uses its separate advertising consent. |

### Security & Audit

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 273 | Admin/staff authentication and MFA | Core | Added | Staff authenticate through verified identity with owner-configurable mandatory passkeys. Local Chromium fixtures exercised first enrollment and subsequent session verification. |
| 274 | Role-based and permission-based access control | Core | Added | Local verified staff use current scoped permissions, active device sessions and revocable roles. Production is owner-only. |
| 275 | Login attempt tracking and failed-login alerts | Core | Added | Local sign-in events drive a failed-login alert without recording unverified identities. |
| 276 | IP restrictions and device/session tracking | Core | Added | The owner can restrict local staff to direct peer addresses. Signed-in devices can be reviewed and revoked, and forged proxy headers do not expand access. |
| 277 | Automatic logout and password policies | Core | Added | Staff accounts enforce idle and absolute session expiry. Local test password enrollment, change and reset enforce the password policy and revoke prior sessions when credentials change. |
| 278 | Sensitive action confirmation | Core | Added | Staff access and role changes require explicit confirmation and recent owner verification. Protected mutations use separate approval where configured. |
| 279 | Audit logs and staff activity history | Core | Added | Analytics displays durable audit history and permission-gated activity export, including the new inventory, catalog and discount actions. |
| 280 | Product, order and payment change history | Core | Added | The product, order and payment admin views show permission-scoped, paginated change history with safe field summaries and event timing. |
| 281 | Data access and export logs | Core | Added | Authorized local reads of orders, customers, returns, support and payments generate privacy-safe audit events that staff can filter and export. |
| 282 | Database backup, restore and encryption | Core | Added | Local MySQL backups are encrypted and authenticated at rest. The restore command verifies tables and migrations in a fresh schema and preserves the source. |
| 283 | API and webhook security | Core | Partial | Scoped app keys, durable receipts, atomic replay handling and resource binding are covered. Provider callbacks now require their expected signature headers and bounded, valid raw JSON. Live delivery interoperability and cross-worker credential invalidation remain open. |
| 284 | Fraud monitoring | Core | Added | Configurable local risk rules use payment and order evidence to flag cases for staff review. |

### Multi-store

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 285 | Multiple stores under one account | Advanced | Decision | Current application database is single-store and global. Tenant identifiers, scoped data migrations and tenant authority are prerequisites. Hostname branding alone does not isolate orders or customers. |
| 286 | Store switching and centralized dashboard | Advanced | Decision | Current application database is single-store and global. Tenant identifiers, scoped data migrations and tenant authority are prerequisites. Hostname branding alone does not isolate orders or customers. |
| 287 | Store-specific and centralized staff | Advanced | Decision | Current application database is single-store and global. Tenant identifiers, scoped data migrations and tenant authority are prerequisites. Hostname branding alone does not isolate orders or customers. |
| 288 | Store-specific/shared inventory | Advanced | Decision | Current application database is single-store and global. Tenant identifiers, scoped data migrations and tenant authority are prerequisites. Hostname branding alone does not isolate orders or customers. |
| 289 | Store-specific pricing and product catalogs | Advanced | Decision | Current application database is single-store and global. Tenant identifiers, scoped data migrations and tenant authority are prerequisites. Hostname branding alone does not isolate orders or customers. |
| 290 | Store-specific domains and settings | Advanced | Decision | Current application database is single-store and global. Tenant identifiers, scoped data migrations and tenant authority are prerequisites. Hostname branding alone does not isolate orders or customers. |
| 291 | Store-level and consolidated reports | Advanced | Decision | Current application database is single-store and global. Tenant identifiers, scoped data migrations and tenant authority are prerequisites. Hostname branding alone does not isolate orders or customers. |
| 292 | Store permissions, activation and suspension | Advanced | Decision | Current application database is single-store and global. Tenant identifiers, scoped data migrations and tenant authority are prerequisites. Hostname branding alone does not isolate orders or customers. |

### Advanced Commerce

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 293 | B2B company accounts and company locations | Advanced | Added | Owners manage wholesale companies, locations and member access. Buyers see only their company locations and purchases. |
| 294 | Wholesale catalogs and customer-specific pricing | Advanced | Added | Private wholesale catalogs apply scoped company or group prices and revalidate them at checkout. |
| 295 | Minimum order quantities and bulk ordering | Advanced | Added | The wholesale kit and bulk-order flow enforces minimums, quantity limits, current price tiers and available component inventory. |
| 296 | Purchase order numbers and payment terms | Advanced | Added | Company checkout accepts a required purchase-order reference, snapshots payment terms and protects retries against duplicate orders. |
| 297 | Net 15/30/60 payment terms | Advanced | Added | Local wholesale supports Net 15/30/60 due dates, pending receipts and an expiry worker that safely releases reserved units after the due date. |
| 298 | Sales representative assignment and commission | Advanced | Added | Companies can have an assigned sales representative and commission rate. Earned commission follows verified receipts. |
| 299 | Supplier/vendor management and vendor portal | Advanced | Added | The owner grants synthetic vendor accounts access to assigned suppliers. The supplier portal shows only its purchase lines and saves an audited dispatch commitment. Warehouse receipt controls inventory. |
| 300 | Purchase management and dropshipping | Advanced | Partial | Warehouse suppliers, purchase orders, acknowledgments, partial receipt and inventory updates work end to end locally. Direct-to-customer supplier fulfilment remains open. |
| 301 | Subscriptions and recurring payments | Advanced | Partial | Existing MySQL fixtures verify customer-approved local membership charges, automatic renewal, billing history and cancellation. Real recurring payments require an approved mandate and payment adapter. |
| 302 | Pre-orders and backorders | Advanced | Added | Domestic wholesale buyers can request future-release preorders or opt-in backorders, review them and convert ready requests to a stock-backed PO. |
| 303 | Product bundles, memberships and loyalty | Advanced | Added | Wholesale kits and loyalty rewards now include a complimentary retail membership with enrollment, cancellation, fixed term renewal and an enforced redemption benefit. |
| 304 | Multi-language and international markets | Advanced | Added | Shoppers choose a configured country profile and the storefront applies its available language copy and published currency displays. A disabled profile falls back to the shopper’s independent preferences. Checkout and fulfilment remain domestic. |
| 305 | Multi-currency checkout and POS | Advanced | Provider | Recurring payment or multi-currency checkout/POS needs an accounting model and approved provider support. |
| 306 | Marketplace selling and headless commerce | Advanced | Partial | Authorized headless catalog APIs and Google/Meta catalog exports expose published merchandise and accurate availability. Marketplace onboarding, order ingestion and settlement remain open. |
| 307 | AI product descriptions, recommendations and customer support | Advanced | Added | Staff can request descriptions, choose suggested related products and draft support replies through an optional loopback Ollama connection. Output requires staff review before save or send. Tests used simulated model responses. A real model requires local installation and configuration. |

### POS

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 308 | POS dashboard and register management | Advanced | Added | The local POS workspace manages active registers by warehouse site and presents register, shift and transaction state. |
| 309 | Open/close register and cash-in/cash-out | Advanced | Added | Cashiers open and close their shifts and record cash in/out, expected cash and declared cash variance. |
| 310 | Barcode scanning and product lookup | Advanced | Added | The register searches variants by barcode, SKU or product name and checks stock at the registered site. |
| 311 | Customer lookup and POS cart | Advanced | Added | Authorized cashiers look up eligible customers, attach them to a basket and update variant quantities before checkout. |
| 312 | Discounts and cash/card/UPI payments | Advanced | Added | POS records permission-checked discounts and synthetic cash, card or UPI payments with retry-safe sale recording. |
| 313 | Receipts, refunds and exchanges | Advanced | Added | POS generates receipt PDFs and handles manager-approved refunds and exchanges with original tender and stock evidence. |
| 314 | Store pickup and local delivery | Advanced | Added | POS supports takeaway, store pickup and local delivery with status transitions and configured delivery prices. |
| 315 | Staff PIN login and manager approval | Advanced | Added | A PIN unlocks an employee register only after verified staff sign-in. Grants are session-bound, time-limited and rate-limited, with independent manager approval for returns. |
| 316 | POS sales reports and inventory synchronization | Advanced | Added | Verified local POS receipts power sale and cash reports, and site and central inventory update in the same transaction. |

### Developer & Platform

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 317 | API documentation and usage limits | Advanced | Added | The local headless API exposes a versioned contract with routes, scopes, pagination and per-plan daily usage limits. |
| 318 | API usage logs and access tokens | Advanced | Added | The owner rotates scoped app access keys and reviews durable route-level daily usage. |
| 319 | Webhook event logs and retry management | Advanced | Added | Webhook event delivery logs retain each attempt. Owners can requeue pending deliveries, and the local worker processes due retries. |
| 320 | Custom app management and app permissions | Advanced | Added | Owners manage custom app configuration and independently grant catalog, order status, webhook and finance permissions. |
| 321 | Metafield and metaobject definitions | Advanced | Added | Admin Integrations defines typed product metafields and reusable metaobjects, with validated entry editing and explicit public product values. |
| 322 | Custom data schemas | Advanced | Added | Owner-defined schemas support text, integer, boolean and date fields, required values and revision-checked updates that preserve existing entries. |
| 323 | CSV bulk processing and background jobs | Advanced | Added | Catalog CSV imports and exports can run as owner-scoped background jobs. The admin tracks result state, can cancel queued work and retrieves private exports. |
| 324 | Job execution and error logs | Advanced | Added | Local workflow jobs retain bounded success and sanitized error history with aggregate outcomes. |
| 325 | Database backups and restore | Advanced | Added | The local database backup utility creates authenticated encrypted archives and restores them into a new schema after validating the file and key. |
| 326 | Store duplication and staging environment | Advanced | Added | An isolated local staging runner clones a synthetic store into a second schema, boots the storefront and API, verifies a COD order, and cleans up all staging credentials and schemas. |
| 327 | Production deployment and platform health monitoring | Advanced | Partial | API and queue monitoring, Hostinger startup and restore isolation are verified locally. The restored fixture also checks HTTPS, domain aliases and country preview routing. Live publishing and monitoring remain out of scope. |

## Staff / Employee


### Dashboard

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 328 | Personal dashboard and assigned tasks | Core | Added | Staff have a private overview of assigned tasks and can record completion once. |
| 329 | Today's assigned orders and pending tasks | Core | Added | Staff dashboard lists today's assigned work and overdue open tasks. Linked orders require order-read permission. |
| 330 | Completed tasks and work history | Core | Added | Assigned staff can complete an open task once and inspect their completed work history. |
| 331 | Assigned customers and products | Core | Added | The staff dashboard lists customer and product assignments derived from the staff member’s order tasks. Customer contact access has a separate permission. |
| 332 | Permission-filtered stock alerts | Core | Added | The Overview stock widget is restricted to accounts with inventory-read permission and uses durable per-SKU thresholds. |
| 333 | Recent activities and notifications | Core | Added | Overview shows recent staff and commerce activity and in-app notifications according to the current account permissions. |
| 334 | Performance summary | Core | Added | Staff see their own tasks assigned/completed, overdue, and on-time or late completion for a selected period. |
| 335 | Staff profile management | Core | Added | Owner manages staff records and access; staff update their own profile and photo and can see their assigned role. |

### Roles

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 336 | Store Manager role | Core | Added | Store Manager preset can be assigned through verified local onboarding and grants core store operations and approval permissions. |
| 337 | Order Manager role | Core | Added | Order Manager preset supports authorized order creation, updates, communications, return visibility and fulfilment. |
| 338 | Product Manager role | Core | Added | Product Manager preset provides catalog operations and inventory read access. |
| 339 | Inventory Manager role | Core | Added | Inventory Manager preset supports stock operations, exports and assigned warehouse management. |
| 340 | Warehouse Staff role | Core | Added | Warehouse Staff preset and site assignments give receiving staff scoped location access. |
| 341 | Customer Support role | Core | Added | Customer Support preset handles support and return queues with permissioned order visibility. |
| 342 | Sales Executive role | Core | Added | Sales Executive preset provides bounded sales, customer and product access. |
| 343 | Marketing Manager role | Core | Added | Marketing Manager preset supports promotions and marketing analytics. |
| 344 | Content Manager role | Core | Added | Content Manager preset provides permissions to read, update and publish content. |
| 345 | Finance Staff role | Core | Added | Finance Staff preset supports payments, reconciliation, approved refunds and permissioned finance exports. |
| 346 | Shipping Manager role | Core | Added | Shipping Manager preset provides fulfilment and shipping report permissions. |
| 347 | Analyst role | Core | Added | Analyst preset provides controlled analytics access and export. |
| 348 | POS Cashier role | Core | Added | The local staff role presets include POS Cashier with limited point-of-sale and assigned-order access. |
| 349 | Developer role | Core | Added | Developer preset provides read-only settings and audit access in the local workspace. |
| 350 | Custom role creation and assignment | Core | Added | Owner creates custom roles from approved permissions and assigns them to verified local staff accounts. |

### Orders

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 351 | View assigned orders | Core | Added | Staff can view orders linked to their persisted tasks through their own workspace and a dedicated permission. |
| 352 | Search and filter assigned orders | Core | Added | Assigned orders support status, order number, SKU and product search with scoped pagination. |
| 353 | Update permitted order statuses | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 354 | Verify payment status | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 355 | Add order notes and contact customers | Core | Added | Staff can record notes and prepare a permissioned local contact preview tied to the order recipient. |
| 356 | Print invoices and packing slips | Core | Added | Admin → Orders → Order documents has printable invoice and packing slip PDFs. Packing slips use the stored shipping address and line items and require order read access. |
| 357 | Fulfill orders and add tracking information | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 358 | Request cancellation and refund approval | Core | Added | File and review order cancellation and gateway refund requests, with policy rules that require approval before execution. |
| 359 | View order timeline | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |

### Products

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 360 | View products | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 361 | Create/edit products when permitted | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 362 | Upload images and manage variants | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 363 | Update prices when permitted | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 364 | Update inventory and SKUs | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 365 | Manage barcodes and categories | Core | Added | Admin Products manages variant barcodes and compatible nested product categories. |
| 366 | Publish products when permitted | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 367 | Submit products for approval | Core | Added | Staff can submit a revision from the normal product workspace and track product approval before applying publication. |

### Warehouse

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 368 | View assigned warehouse stock | Core | Added | Staff see stock in assigned warehouses. Warehouse managers have cross-site visibility. |
| 369 | Receive incoming stock and stock-in entries | Core | Added | Receive manual stock-ins and eligible purchase-order units into the selected location with movement history. |
| 370 | Stock-out entries and stock counts | Core | Added | Inventory supports audited stock-out entries and physical counts, including variance and reservation protection. |
| 371 | Barcode/SKU scanning | Core | Added | Staff scan barcodes or enter SKUs to check each ordered quantity before packing. |
| 372 | Picking and packing lists | Core | Added | Staff use an itemized picking workspace and download an audited order-specific picking PDF. |
| 373 | Packing and dispatch confirmation | Core | Added | An active packing checklist requires verified quantities before packed confirmation. Dispatch uses recorded shipment and parcel workflows. |
| 374 | Transfer stock | Core | Added | Transfer between locations by dispatch and receipt or return. Duplicate requests cannot move stock twice. |
| 375 | Report damaged/missing stock | Core | Added | Record damaged or missing stock with a reason and durable inventory movement. |
| 376 | Stock discrepancy reports | Core | Added | The inventory workspace consolidates physical count shortages and overages by India dates, SKU/barcode and direction. CSV exports require permission and are audited. |

### Customer Support

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 377 | View assigned customer profiles and order history | Core | Added | Assigned support staff can open a permitted customer profile and see only the subset of orders scoped to that staff member. |
| 378 | Update customer details when permitted | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 379 | Add customer notes | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 380 | View and manage complaints | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 381 | Handle return/exchange requests | Core | Added | Assigned customer support can approve, reject and receive returns or exchanges and dispatch and deliver approved replacements only for task-scoped orders. |
| 382 | Respond to enquiries by email/WhatsApp integration | Core | Added | Staff reply in the support transcript and can create private local email or WhatsApp previews with exact retry protection. The customer sees the reply without admin delivery metadata. Live WhatsApp requires a provider. |
| 383 | Track and escalate support tickets | Core | Added | Support staff escalate open tickets with a private reason and high priority. Customers can track the case without seeing internal notes. |
| 384 | Close tickets and record satisfaction | Core | Added | Staff can close support tickets and the owner can rate the resolved conversation once. Staff can view the rating. |

### Marketing

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 385 | Create/edit campaigns when permitted | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 386 | Manage discount codes and promotional banners | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 387 | Create email/SMS/WhatsApp campaigns | Core | Added | Staff author and schedule channel-specific email, SMS and WhatsApp previews. A consent-aware local worker writes one preview per selected channel, with SMS and WhatsApp restricted to synthetic recipients. |
| 388 | View campaign analytics | Core | Added | Analytics reports campaign preview opens, consented visits and attributable confirmed orders by local campaign and date. |
| 389 | Manage blogs, SEO fields and landing pages | Core | Added | Marketing content can create journal posts and landing pages, set SEO fields, preview changes and schedule publication. |

### Finance

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 390 | View payments and transactions | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 391 | Verify payments when permitted | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 392 | View refunds and prepare invoices | Core | Added | Finance can open refund records, order invoices and refund confirmations from linked workspaces. |
| 393 | Download permitted financial reports | Core | Added | Permission-checked finance CSV exports cover tax, capture, refund and payout activity. |
| 394 | Reconcile transactions | Core | Existing | Capability-protected operations exist in admin APIs and workspaces for order updates, payment verification, shipping, products, customers, marketing and reconciliation. Staff access depends on staff identity decisions. |
| 395 | View COD collections and disputes | Core | Added | Finance reviews COD collections, reconciled bank receipts, and COD or gateway dispute evidence. |
| 396 | Request refund approvals | Core | Added | Staff with order and finance access request refunds and track review in the finance approval queue. |

### Account & Security

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 397 | Staff login and logout | Core | Added | Verified invited local Google users can sign in as staff and end the current device session on logout. |
| 398 | Forgot/reset/change password | Core | Added | Eligible synthetic staff accounts can change or recover an explicitly enrolled local password. Recovery revokes existing sessions and passkeys remain required for staff access. |
| 399 | Update profile and profile picture | Core | Added | Staff maintain their own profile and private, normalized profile photo. |
| 400 | View assigned permissions | Core | Added | Staff profile shows the effective permissions from the stored role. |
| 401 | Session management and MFA | Core | Added | The local staff workflow supports passkey verification, family-scoped sessions, expiry, signed-in device inspection and immediate revocation. |
| 402 | View own activity and login history | Core | Added | Staff profile shows its own sign-in and activity history. |

### Approvals

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 403 | Product approval | Core | Added | When enabled, publication approval requires a separate permitted reviewer and exact product revision. |
| 404 | Discount approval | Core | Added | When enabled, discount approval binds the proposed coupon settings and checks the saved revision before applying. |
| 405 | Refund approval | Core | Added | Approval links the exact refund amount, reason and received return to an idempotent gateway operation. |
| 406 | Order cancellation approval | Core | Added | Execute a reviewed cancellation on an eligible order. Stock and the execution audit update in the same transaction. |
| 407 | Inventory adjustment approval | Core | Added | When enabled, a stock adjustment binds the exact amount and inventory revision to distinct review. |
| 408 | Price change approval | Core | Added | When enabled, pricing approval binds the proposed price and product revision to the original request. |
| 409 | Campaign approval | Core | Added | Campaign scheduling can require a separate authorized reviewer for the exact saved campaign revision. |
| 410 | Content publishing approval | Core | Added | Page and theme publishing can require a separate reviewer with the relevant publication permissions. |
| 411 | Multi-level approvals | Core | Added | A locally verified three-person refund workflow supports a requester and two distinct authorized reviewers. |
| 412 | Approval comments, notifications and rejection reasons | Core | Added | Approvals include comments, rejection reasons and an in-app queue for pending and ready decisions. |
| 413 | Approval history | Core | Added | The audit trail retains requests, reviews, comments and execution. |

## Customer / Storefront


### Homepage

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 414 | Store logo, header and footer | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |
| 415 | Navigation menu and search bar | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |
| 416 | Account, cart and wishlist icons | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |
| 417 | Announcement bar and hero banner | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |
| 418 | Image slider and promotional banners | Core | Added | Published homepage slides support accessible controls and can be used alongside scheduled promotional banners. |
| 419 | Featured categories, products and collections | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |
| 420 | Best sellers, new arrivals and trending products | Core | Added | Homepage sections show best sellers, newly published arrivals and trending products from available catalog and sales evidence. |
| 421 | Deals/offers and brand showcase | Core | Added | Staff can add homepage offers and brand showpieces with images, formatted copy and store links. |
| 422 | Testimonials, ratings and review sections | Core | Added | Homepage testimonial blocks and approved visible-product reviews can be published with star ratings. |
| 423 | Video sections and newsletter subscription | Core | Added | Staff can configure direct video with a transcript and publish the newsletter sign-up section. |
| 424 | Social links, contact details and policy links | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |
| 425 | Responsive mobile layout | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |

### Discovery

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 426 | Browse all products, categories and collections | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |
| 427 | Product search, predictive search and suggestions | Core | Existing | Storefront navigation/search, header/footer, offer surfaces and mobile browse views are live locally. Explicit collection data management is tracked separately. |
| 428 | Price, brand, size, color, rating and availability filters | Core | Added | The shop combines price, brand, size, colour, approved customer rating and availability filters. |
| 429 | Sort by price, popularity, newest and best-selling | Core | Added | The shop can sort by price, newest, popular from recent qualifying sales, or best-selling. |
| 430 | Pagination or infinite scrolling | Core | Added | Shop renders 24 products per page after filtering, with previous/next controls; this is display pagination over the currently loaded catalog. |
| 431 | Recently viewed products | Core | Added | Product pages show recently viewed active products for the browser tab. Customers can clear this history. |

### Product Page

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 432 | Product title, images, gallery, zoom and videos | Core | Added | Product details expose the active title, variant-aware gallery, desktop zoom, touch-friendly image view and native product video. |
| 433 | Description, specifications, SKU and brand | Core | Existing | Store product details expose names, descriptions, specifications, variants, prices and buy/quick-add actions. `product-seo.test.ts`, browser cart checks. |
| 434 | Price, compare-at price and discount | Core | Existing | Store product details expose names, descriptions, specifications, variants, prices and buy/quick-add actions. `product-seo.test.ts`, browser cart checks. |
| 435 | Variant selectors and quantity selector | Core | Existing | Store product details expose names, descriptions, specifications, variants, prices and buy/quick-add actions. `product-seo.test.ts`, browser cart checks. |
| 436 | Stock availability and estimated delivery | Core | Added | Product details show the selected option's availability and estimate local delivery for an entered PIN using the selected quantity. |
| 437 | Shipping, tax, return and warranty information | Core | Added | Product detail shows tax-inclusive price information, delivery options, return policy and optional per-product warranty information. |
| 438 | Add to cart and buy now | Core | Existing | Store product details expose names, descriptions, specifications, variants, prices and buy/quick-add actions. `product-seo.test.ts`, browser cart checks. |
| 439 | Wishlist and product sharing | Core | Added | Product pages have wishlist and share actions. Sharing uses the device share sheet, clipboard, or a copyable public link. |
| 440 | Reviews, ratings and Q&A | Core | Added | Existing verified-purchase reviews and ratings now appear with moderated product Q&A. Public questions omit account identities. |
| 441 | Related, complementary and recommended products | Core | Added | Product pages display curated related and complementary choices, frequently bought together items, and available category recommendations. |

### Authentication

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 442 | Registration and login | Core | Added | Synthetic customers can register through an encrypted and single-use fixture email link and sign in through normal rotating sessions. Existing Google account handling remains enabled where configured. |
| 443 | Email/mobile login and OTP authentication | Core | Deferred | SMS/mobile OTP authentication is outside this pass at the user’s request. Existing verified Google login is used. |
| 444 | Password login where enabled and password reset | Core | Added | Opt-in fixture password sign-in, password change and one-time recovery work through the customer account. Test reset links and local credentials are isolated from production. |
| 445 | Email and mobile verification | Core | Partial | Local registration verifies synthetic email through one-use links. Existing Google logins verify the identity email. Mobile verification is deferred. |
| 446 | Google/Apple social login where enabled | Core | Added | Google sign-in is retained. Opt-in local Apple sessions require a recent verified provider claim and an independent Apple subject. MySQL tests verify sign-in, session rotation, account removal and blocked email-only linking. Provider onboarding was outside the fixture run. |
| 447 | Logout and session management | Core | Added | Customers can sign out this device or revoke another session in profile settings. Revocation applies after token rotation. |
| 448 | Account deletion request | Core | Existing | Identity-confirmed deletion, multiple saved addresses and owner-only order history/details are wired. `auth.test.ts`, `privacy-boundaries.test.ts`, `portal-commerce-ui.test.ts`. |

### Account

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 449 | Customer dashboard and profile editing | Core | Added | Account Profile settings edits display name, delivery phone, consent and downloads account records; saved values persist in MySQL and feed the account and checkout. |
| 450 | Manage name, email, mobile and profile picture | Core | Added | Customers edit name, delivery phone, contact email and private profile image. The verified sign-in identity is preserved. |
| 451 | Saved multiple addresses | Core | Existing | Identity-confirmed deletion, multiple saved addresses and owner-only order history/details are wired. `auth.test.ts`, `privacy-boundaries.test.ts`, `portal-commerce-ui.test.ts`. |
| 452 | Default billing and shipping addresses | Core | Added | Account stores separate defaults for billing and delivery. Both flow into checkout and the order snapshot. |
| 453 | Order history and order details | Core | Existing | Identity-confirmed deletion, multiple saved addresses and owner-only order history/details are wired. `auth.test.ts`, `privacy-boundaries.test.ts`, `portal-commerce-ui.test.ts`. |
| 454 | Track and eligible cancellation of orders | Core | Added | Customers have contact-verified tracking and owner-scoped cancellation for confirmed COD orders before processing. The same request releases stock once. |
| 455 | Return/exchange requests and refund status | Core | Added | Customer returns cover submitted issues, stock-aware replacement selection, refund status and replacement tracking. Exchanges for a product issue use the same-product options and staff review. |
| 456 | Reorder/buy again and invoice downloads | Core | Added | My Orders → Buy again uses the current catalog and owner-scoped cart, skips unavailable quantities and safely handles repeated requests. Invoice PDFs already supported. `customer-profile.test.ts`. |
| 457 | Wishlist and saved payment methods where supported | Core | Added | Customer accounts retain their wishlist and can save or remove supported named local payment fixtures. No live card or bank details are collected. |
| 458 | Gift card balance and loyalty/referral rewards | Core | Added | Customer account shows gift balances plus purchase and referral points, gift-card conversions and post-refund adjustments. |
| 459 | Subscription management | Core | Added | Eligible customers accept renewal terms, browse test charge history, replace a saved test card, and cancel or resume recurring renewal. Cancelling preserves access through the paid period. |
| 460 | Communication, marketing and privacy preferences | Core | Added | Account settings manage email and SMS consent records, verified-email newsletter membership, cookie choices and data export. SMS delivery remains deferred. |

### Cart

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 461 | Add/remove products and change quantity | Core | Existing | Bag quantity, pricing, signed-in/guest persistence, merge and reload use server validation; `cart-wishlist-persistence.test.ts`, `browser-cart.test.ts`. |
| 462 | Change product variants | Core | Added | Customers replace a size or color in the bag in one transaction. The service checks the active variant, current quantity and stock before changing either line. |
| 463 | Stock and availability validation | Core | Existing | Bag quantity, pricing, signed-in/guest persistence, merge and reload use server validation; `cart-wishlist-persistence.test.ts`, `browser-cart.test.ts`. |
| 464 | Subtotal, discounts, taxes and shipping estimates | Core | Existing | Bag quantity, pricing, signed-in/guest persistence, merge and reload use server validation; `cart-wishlist-persistence.test.ts`, `browser-cart.test.ts`. |
| 465 | Apply/remove coupon and gift card | Core | Added | In the bag customers select or remove a claimed gift card and can apply or remove a coupon. Checkout revalidates gift balance against the final order total. |
| 466 | Cart notes and save for later | Core | Added | Guest and signed-in bags support saved delivery notes, save for later, restore and remove. Checkout copies the saved delivery note into its order snapshot. |
| 467 | Recommended products and free-shipping progress | Core | Added | The bag shows progress toward the current free-delivery threshold and recommends available products outside the bag. |
| 468 | Guest and logged-in carts | Core | Existing | Bag quantity, pricing, signed-in/guest persistence, merge and reload use server validation; `cart-wishlist-persistence.test.ts`, `browser-cart.test.ts`. |
| 469 | Cart persistence and cart merge after login | Core | Existing | Bag quantity, pricing, signed-in/guest persistence, merge and reload use server validation; `cart-wishlist-persistence.test.ts`, `browser-cart.test.ts`. |
| 470 | Account-based cross-device cart sync | Core | Existing | Bag quantity, pricing, signed-in/guest persistence, merge and reload use server validation; `cart-wishlist-persistence.test.ts`, `browser-cart.test.ts`. |

### Checkout

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 471 | Guest and logged-in checkout | Core | Existing | Checkout collects contact and PIN details, calculates current delivery/prices, offers allowed payment methods, supports retries and shows confirmation. `online-payment-offers.test.ts`, `manual-delivery.test.ts`, `order-flow-reliability.test.ts`. |
| 472 | Contact information and email/mobile | Core | Existing | Checkout collects contact and PIN details, calculates current delivery/prices, offers allowed payment methods, supports retries and shows confirmation. `online-payment-offers.test.ts`, `manual-delivery.test.ts`, `order-flow-reliability.test.ts`. |
| 473 | Shipping and billing addresses | Core | Added | Checkout collects separate billing and delivery addresses with matching validation and storage. Admin Orders and invoice PDF display both when they differ. `customer-delivery-contact.test.ts`. |
| 474 | PIN code validation and address autocomplete | Core | Existing | Checkout collects contact and PIN details, calculates current delivery/prices, offers allowed payment methods, supports retries and shows confirmation. `online-payment-offers.test.ts`, `manual-delivery.test.ts`, `order-flow-reliability.test.ts`. |
| 475 | Shipping method and delivery estimate | Core | Existing | Checkout collects contact and PIN details, calculates current delivery/prices, offers allowed payment methods, supports retries and shows confirmation. `online-payment-offers.test.ts`, `manual-delivery.test.ts`, `order-flow-reliability.test.ts`. |
| 476 | Pickup selection where offered | Core | Added | Checkout offers named pickup locations. The selected location and collection information stay on the order. |
| 477 | Coupon/gift card and order summary | Core | Added | Checkout lists claimed, funded gift cards. A fully funded card can pay for an order, and a supported refund credits that card. Order summaries show totals and recorded terms acceptance. |
| 478 | Subtotal, discounts, shipping, tax and grand total | Core | Existing | Checkout collects contact and PIN details, calculates current delivery/prices, offers allowed payment methods, supports retries and shows confirmation. `online-payment-offers.test.ts`, `manual-delivery.test.ts`, `order-flow-reliability.test.ts`. |
| 479 | Payment method selection | Core | Existing | Checkout collects contact and PIN details, calculates current delivery/prices, offers allowed payment methods, supports retries and shows confirmation. `online-payment-offers.test.ts`, `manual-delivery.test.ts`, `order-flow-reliability.test.ts`. |
| 480 | UPI, cards, net banking, wallets and COD where enabled | Core | Added | Local checkout supports synthetic UPI, cards, net banking and wallets, plus existing COD and manual bank transfer. Checkout remains INR. |
| 481 | Terms acceptance and place order | Core | Added | Checkout requires acceptance of the displayed terms and return policy. The accepted version and server timestamp are saved with the order. Previous orders can be replayed. |
| 482 | Payment failure handling and retry | Core | Existing | Checkout collects contact and PIN details, calculates current delivery/prices, offers allowed payment methods, supports retries and shows confirmation. `online-payment-offers.test.ts`, `manual-delivery.test.ts`, `order-flow-reliability.test.ts`. |
| 483 | Order confirmation and thank-you page | Core | Existing | Checkout collects contact and PIN details, calculates current delivery/prices, offers allowed payment methods, supports retries and shows confirmation. `online-payment-offers.test.ts`, `manual-delivery.test.ts`, `order-flow-reliability.test.ts`. |

### Order Tracking

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 484 | Order confirmation and order number | Core | Existing | Order confirmation, items and authenticated/account or guest-verified tracking milestones work. `portal-commerce-ui.test.ts`, `delivery-cycle.test.ts`. |
| 485 | Order date and ordered products | Core | Existing | Order confirmation, items and authenticated/account or guest-verified tracking milestones work. `portal-commerce-ui.test.ts`, `delivery-cycle.test.ts`. |
| 486 | Payment and fulfillment status | Core | Existing | Order confirmation, items and authenticated/account or guest-verified tracking milestones work. `portal-commerce-ui.test.ts`, `delivery-cycle.test.ts`. |
| 487 | Processing, packed, shipped, out-for-delivery and delivered milestones | Core | Existing | Order confirmation, items and authenticated/account or guest-verified tracking milestones work. `portal-commerce-ui.test.ts`, `delivery-cycle.test.ts`. |
| 488 | Courier details, tracking ID and tracking link | Core | Added | Contact-verified guest tracking and account orders show courier, shipment ID and valid HTTPS tracking links for eligible shipments and split parcels. |
| 489 | Estimated delivery date and notifications | Core | Added | Account and verified guest tracking show the saved delivery window. Staff revisions trigger customer notifications. |
| 490 | Contact support and download invoice | Core | Added | Order owners can download the invoice and open linked support directly from tracking. Guest tracking offers contact support. |

### Returns

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 491 | Request return and select products/quantities | Core | Existing | Customer return quantities, reason text and submission use server validation; return policy route already exists. `mysql-commerce-wiring.test.ts`. |
| 492 | Choose return reason and upload photos | Core | Added | Return requests support a reason code and up to four optional private, resized photos. Photo downloads are authenticated and account-scoped, with a staff permission check. |
| 493 | Add comments and submit request | Core | Existing | Customer return quantities, reason text and submission use server validation; return policy route already exists. `mysql-commerce-wiring.test.ts`. |
| 494 | View return status and pickup tracking | Core | Added | Staff schedule, cancel and record collection for an approved return pickup. The customer sees courier, tracking reference and pickup state in Returns. |
| 495 | Request exchange and choose replacement variant | Core | Added | Customers select a replacement for eligible return units. Staff approval reserves the variant and sends an account update. |
| 496 | View exchange status | Core | Added | Returns shows replacement status, last update, price difference and shipment tracking details. |
| 497 | Track refund and receive completion notification | Core | Added | Customers track gateway refunds and recorded COD reimbursements, see the completion notice and download a private refund confirmation. |
| 498 | Access return policy | Core | Existing | Customer return quantities, reason text and submission use server validation; return policy route already exists. `mysql-commerce-wiring.test.ts`. |

### Engagement

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 499 | Add/remove wishlist items and move to cart | Core | Added | Customers can move a chosen in-stock wishlist variant to the bag. Removing the saved item and adding the bag quantity commit together. |
| 500 | Share wishlist and persist wishlist | Core | Added | Account wishlists persist. Customers use expiring share links that can be replaced or revoked and expose public product fields only. |
| 501 | Back-in-stock and price-drop alerts | Core | Added | A signed-in shopper can subscribe to back-in-stock or price-drop alerts for an option and manage alerts from Account. |
| 502 | Recently viewed products and product comparison | Core | Added | Product pages display recently viewed products with a clear-history control. The shop compares prices, availability and options for up to three active products. |
| 503 | Personalized product recommendations and offers | Core | Existing | Product signals drive recommendations and visitor targeting drives offers. Existing public catalog filtering applies. |

### Reviews

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 504 | Submit star ratings and written reviews | Core | Added | Customers can submit a rating and written review for delivered purchases. Reviews join an admin moderation queue. |
| 505 | Upload image/video reviews | Core | Added | Eligible customers attach photos and validated MP4 clips to reviews. Owners and moderators have access before approval, with safe public playback after approval. |
| 506 | Verified purchase indicator | Core | Added | The delivered order and variant provide the verified-purchase indicator. Only published reviews can display it publicly. |
| 507 | Edit/delete own review where allowed | Core | Added | Customers can edit or delete their own review. Edits require a new moderation decision. |
| 508 | Helpful voting and review sorting | Core | Added | Signed-in customers can mark another customer's review helpful. Public lists sort by recent, helpful or rating. |
| 509 | Report review and view admin replies | Core | Added | Customers can send a private review report. Staff can moderate the review and publish a reply. |

### Support

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 510 | Contact form, email, phone and WhatsApp support | Core | Added | Contact includes a ticket form, configured email and phone links and an optional WhatsApp link. The form uses the staff inbox. |
| 511 | Live chat and support ticket creation | Core | Added | Contact opens a private, automatically refreshed support conversation. Staff can reply from the support queue and add private notes. |
| 512 | Ticket history and FAQ/help center | Core | Added | Customers can review support conversations and use the FAQ and help pages. |
| 513 | Order, payment and return queries | Core | Added | Customers link order, payment and return questions to an owned order. Staff can open that order from the case. |
| 514 | Complaint registration and status tracking | Core | Added | Customers submit complaints and track the priority, conversation and resolution status. |
| 515 | Chat history | Core | Added | Guest threads keep an expiring access token in the originating tab. Signed-in accounts retain their ticket history and messages in Account. |

### Notifications

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 516 | Registration and OTP notifications | Core | Deferred | OTP notifications are excluded. Account welcome template exists but registration-event email is not wired. |
| 517 | Order and payment confirmation/failure | Core | Added | Accepted orders and verified payment failures create account notices and queue separate transactional emails. |
| 518 | Processing, shipment, tracking and delivery updates | Core | Added | Processing, dispatch, tracking updates and delivery milestones appear in the account and queue email. |
| 519 | Cancellation, return, refund and exchange updates | Core | Added | Cancellation, returns, refund and replacement milestones appear in the private account inbox and queue email. |
| 520 | Abandoned cart reminders | Core | Added | The local scheduler previews an abandoned-bag reminder for eligible opted-in customers, with an owner-bound recovery link. |
| 521 | Back-in-stock alerts | Core | Added | A local stock update can notify a subscribed customer in the account inbox. The worker avoids duplicate notices. |
| 522 | Promotional email/SMS/WhatsApp and push notifications | Core | Partial | Scheduled campaign fixtures appear in the local inbox. Browser desktop notices require browser permission and a separate promotional opt-in. Live sends and background device push remain open. |
| 523 | Notification preferences | Core | Added | Customers manage which order, return or support notices go to their account inbox. |

### Advanced Shopping

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 524 | Purchase/redeem gift cards | Advanced | Added | Customers can buy and share fixed-value gift cards with sample payments. The recipient claims once and spends from the existing gift ledger. Receipt codes are encrypted. |
| 525 | Loyalty points and rewards | Advanced | Added | Mature verified purchases earn points; eligible referrals also earn points. Conversions issue one gift card per redemption and later refunds adjust the ledger. |
| 526 | Referral program and affiliate links | Advanced | Added | Customer referrals work alongside affiliate campaigns. A staff payout allocates an exact imported bank debit to mature commissions with audit history. |
| 527 | Membership plans and subscriptions | Advanced | Added | Merchants configure complimentary or recurring fixed-term membership plans. Synthetic test charges and loyalty benefits use the terms the customer accepted, with renewal and cancellation in Account. |
| 528 | Recurring payments and pre-orders | Advanced | Added | A local worker captures one simulated recurring payment per membership billing cycle. Existing wholesale preorders convert to normal purchase orders after a fresh stock check. |
| 529 | Product bundles and wholesale/bulk purchasing | Advanced | Added | Owners define wholesale product kits. Buyers add kits and bulk items to quotes and purchase orders with component-level availability and stock reservation. |
| 530 | Company accounts where enabled | Advanced | Added | Verified buyers can open the approved wholesale company account, select authorized locations and see their purchase orders and related order status. |
| 531 | Multi-language and multi-currency experience | Advanced | Added | The local storefront remembers independently selected languages and display currencies. Product, collection and page copy can be translated, and prices use explicit per-variant amounts. Settlement remains INR. |
| 532 | Accessibility, cookie and privacy preferences | Advanced | Added | The cookie preferences dialog supports keyboard focus, Escape and mobile layouts. Browser Global Privacy Control disables optional browser and server tracking. |

## Platform-wide


### Sales Channels

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 533 | Online store, mobile app, social channels and POS | Advanced | Partial | Online, POS and wholesale share one order store. The local installable web app has mobile icons and a generic offline page for public browsing. Native mobile apps and live social selling remain open. |
| 534 | Facebook/Instagram, Google Shopping and supported marketplace integrations | Advanced | Partial | Google XML and Facebook/Instagram TSV exports include published product variants, tax-inclusive prices and availability checks. Live onboarding, marketplace order imports and other marketplace adapters remain open. |
| 535 | Buy buttons and external website embeds | Advanced | Added | Admin Content generates external buy links and signed origin-scoped static iframe cards. The selected product and variant hand off to the standard storefront. |
| 536 | Headless commerce API | Advanced | Added | A documented, versioned local headless catalog supports scoped paged REST and typed read-only GraphQL. |
| 537 | Channel-specific product availability, pricing and inventory | Advanced | Added | POS sites can set variant visibility, INR pricing and stock floors. Register sale and exchange enforce the policy over assigned stock and preserve online catalog prices and inventory reservations. |
| 538 | Centralized orders and channel-level reports | Advanced | Added | Wholesale and POS orders use the central orders table with channel filters, badges and channel-level sales reports. |

### Localization

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 539 | Create country/region markets | Advanced | Added | The owner can create, edit, enable or disable audited validated country profiles. Each profile carries a storefront language and display currency. |
| 540 | Currency selection and local pricing | Advanced | Added | Shopper currency choice persists locally. The storefront displays manually set variant prices in USD, EUR or GBP when available, with the INR purchase price retained. |
| 541 | Language translation for products, collections and pages | Advanced | Added | Staff publish versioned Hindi and Telugu product, collection and page translations. Shoppers can select a language, with original copy available where a translation is missing. |
| 542 | Country-specific domains | Advanced | Added | Read-only .localhost country previews select the published market language and display currency through the hostname. Checkout navigation returns to the primary site. Tested country translation and GBP preview on the restored fixture. Public DNS, duties and international checkout remain separate. |
| 543 | Country-specific shipping, tax and catalogs | Advanced | Partial | Local country profiles control catalog exclusions, which apply to browse, detail and recommendations. Foreign-country carrier, tax and settlement rules remain open. |
| 544 | Market-specific discounts and availability | Advanced | Added | Owner rules control market visibility and coupon eligibility. Browsing uses the selected market and country preview. The local INR quote and order transaction, including staff drafts, recheck the product and coupon against the delivery country. |
| 545 | International checkout | Advanced | Decision | Markets need explicit region/currency tax, delivery and availability rules, translations, domains and supported payments. |

### Financial Management

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 546 | Gross/net revenue and gross profit | Advanced | Added | Financial Analytics shows gross sales, net sales, recognized revenue and merchandise gross profit with historical cost coverage. |
| 547 | COGS and operating expenses | Advanced | Added | Finance reports historical merchandise costs and records operating expenses and audited reversals. |
| 548 | Shipping and gateway expenses | Advanced | Added | Finance records invoice-backed freight charges by shipment and compares them with reconciled gateway and COD fees. Reports and CSV identify missing cost evidence. |
| 549 | Refund expenses and tax liabilities | Advanced | Added | Finance shows completed refund expenses and GST liability movement by component using numbered invoices and credit notes. |
| 550 | Payment settlements, payouts and outstanding payments | Advanced | Added | Local payments include gateway and COD statement reporting, outstanding ageing and immutable dated CSV snapshots. Provider and bank rows use local test evidence. |
| 551 | COD reconciliation | Advanced | Added | An exact bank credit can reconcile several eligible COD courier remittances atomically, with separate split-parcel evidence and prevention of duplicate credit allocation. |
| 552 | Sales reconciliation and P&L reports | Advanced | Added | Local finance shows order-period operating results next to statement-period gateway and COD reconciliation. Missing cost or reconciliation evidence is flagged. |
| 553 | Financial exports and accounting integration | Advanced | Added | Local finance reports provide audited CSV downloads and headless accounting export through a dedicated scoped key. The preset connection uses local test data. |

### Non-functional Requirements

| Excel row | Requirement | Priority | Status | Current support and remaining work |
| ---: | --- | --- | --- | --- |
| 554 | Tenant data isolation and store-level authorization | Core | Decision | Single-store data model. Do not onboard a second store until store-scoped schema and authorization are complete. |
| 555 | Backend-enforced RBAC on every protected API | Core | Partial | HTTP tests check anonymous and customer denial across registered admin/staff routes. Signed claim validation accepts existing database roles and leaves effective permissions to the server. Complete role and record-scope coverage remains open. |
| 556 | Auditability of sensitive actions | Core | Partial | The admin audit view reads durable, paginated metadata. Sensitive reads, document downloads and inventory policy changes record actor and resource without copying private payloads. Additional resource coverage remains open. |
| 557 | Secure authentication, encryption and secret management | Core | Added | Strict signed access claims, distinct production secrets and exact HTTPS origins are verified. The encryption rollover command checks and re-encrypts existing records before old-key removal. The disposable database verified six ciphertext types with the new key only. |
| 558 | Input validation and protection against common web vulnerabilities | Core | Partial | Exact origins, strict callback headers, UTF-8 JSON and bounded payment fields are tested alongside existing CSP, validation and private caching. Wider endpoint and live-provider review remains open. |
| 559 | Responsive and accessible UI | Core | Added | Keyboard navigation and 360px layouts were verified for the core storefront routes, focus and consent controls. Existing admin responsive layouts remain available. |
| 560 | Search, pagination and bulk-operation performance | Core | Added | Catalog filtering, stable sorting, facets and pagination run in MySQL. CSV export bounds its matching variants ahead of product hydration. Local fixtures exercised page and export boundaries. |
| 561 | Background processing for imports, exports and notifications | Core | Added | Catalog import and export jobs run in the local worker alongside the existing notification queue. Owner-scoped status records and downloads survive refreshes. |
| 562 | Retry and idempotency for payment/webhook operations | Core | Existing | Durable payment/webhook retries and idempotency, versioned Prisma migrations and request rate limits. See MySQL and payment fixture suites. |
| 563 | Monitoring, error logging and alerting | Core | Added | Admin can review local DB and queue health and recent route failures. The worker records sanitized alert and error summaries without request contents. |
| 564 | Automated backups and tested restore process | Core | Added | A local worker checks once an hour for a daily encrypted snapshot. A restore drill verified structure, and a separate synthetic staging run verified checkout against restored data. |
| 565 | Automated unit, integration and end-to-end tests | Core | Added | Repeatable storefront Chromium smoke, API unit tests and local MySQL integration tests exercise checkout, settings, accessibility and consent. |
| 566 | Data migration and versioning strategy | Core | Existing | Durable payment/webhook retries and idempotency, versioned Prisma migrations and request rate limits. See MySQL and payment fixture suites. |
| 567 | Rate limiting and API versioning | Core | Existing | Durable payment/webhook retries and idempotency, versioned Prisma migrations and request rate limits. See MySQL and payment fixture suites. |
| 568 | Privacy consent, retention and deletion workflows | Core | Added | Consent, account export and erasure are joined by a local retention preview and bounded audited cleanup. Financial evidence is preserved. External providers have separate deletion processes. |
