export type VariantOption={name:string;values:string[]};
export type Variant={id:string;sku:string;title?:string;options:Record<string,string>;price:number;mrp:number;stock:number;inventoryTracked?:boolean;image?:string;imageAlt?:string};
export type ProductType="standard"|"apparel"|"custom";
export type Product = { id:string; maxPerOrder?:number|null; maxPerCustomer?:number|null; slug?:string; name:string; category:string; taxRate?:number; priceIncludesTax?:boolean; price:number; mrp:number; badge?:string; tone:string; glyph:string;image?:string;imageAlt?:string;images?:Array<{url:string;alt:string}>;description?:string;brand?:string;createdAt?:string;specifications?:Record<string,string>;seoTitle?:string;seoDescription?:string;productType?:ProductType;options?:VariantOption[];variants?:Variant[];preview?:true;presentation?:import("../../commerce-api/src/product-presentation-contract").ProductPresentation;media?:Array<{url:string;alt:string;type:import("../../commerce-api/src/product-presentation-contract").ProductAssetKind;position:number;variantId?:string;colour?:string|null}> };
export const products: Product[] = [
  {
    "id": "p1",
    "preview": true,
    "slug": "rose-cotton-kurta-set",
    "name": "Rose Cotton Kurta Set",
    "category": "Kurtas & Sets",
    "price": 1499,
    "mrp": 1499,
    "badge": "Sample",
    "tone": "#eadedb",
    "glyph": "\u2727",
    "image": "/images/clothing/rose-cotton-kurta-set.svg",
    "images": [
      {"url": "/images/clothing/rose-cotton-kurta-set.svg", "alt": "Rose Cotton Kurta Set — sample style illustration"},
      {"url": "/images/clothing/rose-cotton-kurta-set-detail.svg", "alt": "Rose Cotton Kurta Set — close-up of sample garment illustration"}
    ],
    "productType": "apparel",
    "options": [
      {
        "name": "Size",
        "values": [
          "XS",
          "S",
          "M",
          "L",
          "XL"
        ]
      },
      {
        "name": "Color",
        "values": [
          "Rose",
          "Ivory"
        ]
      }
    ],
    "variants": [
      {
        "id": "p1-0-0",
        "sku": "PKG-P1-0-0",
        "title": "XS / Rose",
        "options": {
          "Size": "XS",
          "Color": "Rose"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-0-1",
        "sku": "PKG-P1-0-1",
        "title": "XS / Ivory",
        "options": {
          "Size": "XS",
          "Color": "Ivory"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-1-0",
        "sku": "PKG-P1-1-0",
        "title": "S / Rose",
        "options": {
          "Size": "S",
          "Color": "Rose"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-1-1",
        "sku": "PKG-P1-1-1",
        "title": "S / Ivory",
        "options": {
          "Size": "S",
          "Color": "Ivory"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-2-0",
        "sku": "PKG-P1-2-0",
        "title": "M / Rose",
        "options": {
          "Size": "M",
          "Color": "Rose"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-2-1",
        "sku": "PKG-P1-2-1",
        "title": "M / Ivory",
        "options": {
          "Size": "M",
          "Color": "Ivory"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-3-0",
        "sku": "PKG-P1-3-0",
        "title": "L / Rose",
        "options": {
          "Size": "L",
          "Color": "Rose"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-3-1",
        "sku": "PKG-P1-3-1",
        "title": "L / Ivory",
        "options": {
          "Size": "L",
          "Color": "Ivory"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-4-0",
        "sku": "PKG-P1-4-0",
        "title": "XL / Rose",
        "options": {
          "Size": "XL",
          "Color": "Rose"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      },
      {
        "id": "p1-4-1",
        "sku": "PKG-P1-4-1",
        "title": "XL / Ivory",
        "options": {
          "Size": "XL",
          "Color": "Ivory"
        },
        "price": 1499,
        "mrp": 1499,
        "stock": 25
      }
    ]
  },
  {
    "id": "p2",
    "preview": true,
    "slug": "indigo-everyday-kurta",
    "name": "Indigo Everyday Kurta",
    "category": "Kurtas & Sets",
    "price": 899,
    "mrp": 899,
    "badge": "Sample",
    "tone": "#eadedb",
    "glyph": "\u2727",
    "image": "/images/clothing/indigo-everyday-kurta.svg",
    "images": [
      {"url": "/images/clothing/indigo-everyday-kurta.svg", "alt": "Indigo Everyday Kurta — sample style illustration"},
      {"url": "/images/clothing/indigo-everyday-kurta-detail.svg", "alt": "Indigo Everyday Kurta — close-up of sample garment illustration"}
    ],
    "productType": "apparel",
    "options": [
      {
        "name": "Size",
        "values": [
          "XS",
          "S",
          "M",
          "L",
          "XL"
        ]
      },
      {
        "name": "Color",
        "values": [
          "Indigo",
          "Ivory"
        ]
      }
    ],
    "variants": [
      {
        "id": "p2-0-0",
        "sku": "PKG-P2-0-0",
        "title": "XS / Indigo",
        "options": {
          "Size": "XS",
          "Color": "Indigo"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-0-1",
        "sku": "PKG-P2-0-1",
        "title": "XS / Ivory",
        "options": {
          "Size": "XS",
          "Color": "Ivory"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-1-0",
        "sku": "PKG-P2-1-0",
        "title": "S / Indigo",
        "options": {
          "Size": "S",
          "Color": "Indigo"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-1-1",
        "sku": "PKG-P2-1-1",
        "title": "S / Ivory",
        "options": {
          "Size": "S",
          "Color": "Ivory"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-2-0",
        "sku": "PKG-P2-2-0",
        "title": "M / Indigo",
        "options": {
          "Size": "M",
          "Color": "Indigo"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-2-1",
        "sku": "PKG-P2-2-1",
        "title": "M / Ivory",
        "options": {
          "Size": "M",
          "Color": "Ivory"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-3-0",
        "sku": "PKG-P2-3-0",
        "title": "L / Indigo",
        "options": {
          "Size": "L",
          "Color": "Indigo"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-3-1",
        "sku": "PKG-P2-3-1",
        "title": "L / Ivory",
        "options": {
          "Size": "L",
          "Color": "Ivory"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-4-0",
        "sku": "PKG-P2-4-0",
        "title": "XL / Indigo",
        "options": {
          "Size": "XL",
          "Color": "Indigo"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      },
      {
        "id": "p2-4-1",
        "sku": "PKG-P2-4-1",
        "title": "XL / Ivory",
        "options": {
          "Size": "XL",
          "Color": "Ivory"
        },
        "price": 899,
        "mrp": 899,
        "stock": 25
      }
    ]
  },
  {
    "id": "p3",
    "preview": true,
    "slug": "sage-midi-dress",
    "name": "Sage Midi Dress",
    "category": "Dresses",
    "price": 1299,
    "mrp": 1299,
    "badge": "Sample",
    "tone": "#eadedb",
    "glyph": "\u2727",
    "image": "/images/clothing/sage-midi-dress.svg",
    "images": [
      {"url": "/images/clothing/sage-midi-dress.svg", "alt": "Sage Midi Dress — sample style illustration"},
      {"url": "/images/clothing/sage-midi-dress-detail.svg", "alt": "Sage Midi Dress — close-up of sample garment illustration"}
    ],
    "productType": "apparel",
    "options": [
      {
        "name": "Size",
        "values": [
          "XS",
          "S",
          "M",
          "L",
          "XL"
        ]
      },
      {
        "name": "Color",
        "values": [
          "Sage",
          "Black"
        ]
      }
    ],
    "variants": [
      {
        "id": "p3-0-0",
        "sku": "PKG-P3-0-0",
        "title": "XS / Sage",
        "options": {
          "Size": "XS",
          "Color": "Sage"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-0-1",
        "sku": "PKG-P3-0-1",
        "title": "XS / Black",
        "options": {
          "Size": "XS",
          "Color": "Black"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-1-0",
        "sku": "PKG-P3-1-0",
        "title": "S / Sage",
        "options": {
          "Size": "S",
          "Color": "Sage"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-1-1",
        "sku": "PKG-P3-1-1",
        "title": "S / Black",
        "options": {
          "Size": "S",
          "Color": "Black"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-2-0",
        "sku": "PKG-P3-2-0",
        "title": "M / Sage",
        "options": {
          "Size": "M",
          "Color": "Sage"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-2-1",
        "sku": "PKG-P3-2-1",
        "title": "M / Black",
        "options": {
          "Size": "M",
          "Color": "Black"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-3-0",
        "sku": "PKG-P3-3-0",
        "title": "L / Sage",
        "options": {
          "Size": "L",
          "Color": "Sage"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-3-1",
        "sku": "PKG-P3-3-1",
        "title": "L / Black",
        "options": {
          "Size": "L",
          "Color": "Black"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-4-0",
        "sku": "PKG-P3-4-0",
        "title": "XL / Sage",
        "options": {
          "Size": "XL",
          "Color": "Sage"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      },
      {
        "id": "p3-4-1",
        "sku": "PKG-P3-4-1",
        "title": "XL / Black",
        "options": {
          "Size": "XL",
          "Color": "Black"
        },
        "price": 1299,
        "mrp": 1299,
        "stock": 25
      }
    ]
  },
  {
    "id": "p4",
    "preview": true,
    "slug": "blush-wrap-dress",
    "name": "Blush Wrap Dress",
    "category": "Dresses",
    "price": 1599,
    "mrp": 1599,
    "badge": "Sample",
    "tone": "#eadedb",
    "glyph": "\u2727",
    "image": "/images/clothing/blush-wrap-dress.svg",
    "images": [
      {"url": "/images/clothing/blush-wrap-dress.svg", "alt": "Blush Wrap Dress — sample style illustration"},
      {"url": "/images/clothing/blush-wrap-dress-detail.svg", "alt": "Blush Wrap Dress — close-up of sample garment illustration"}
    ],
    "productType": "apparel",
    "options": [
      {
        "name": "Size",
        "values": [
          "XS",
          "S",
          "M",
          "L",
          "XL"
        ]
      },
      {
        "name": "Color",
        "values": [
          "Blush",
          "Ink"
        ]
      }
    ],
    "variants": [
      {
        "id": "p4-0-0",
        "sku": "PKG-P4-0-0",
        "title": "XS / Blush",
        "options": {
          "Size": "XS",
          "Color": "Blush"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-0-1",
        "sku": "PKG-P4-0-1",
        "title": "XS / Ink",
        "options": {
          "Size": "XS",
          "Color": "Ink"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-1-0",
        "sku": "PKG-P4-1-0",
        "title": "S / Blush",
        "options": {
          "Size": "S",
          "Color": "Blush"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-1-1",
        "sku": "PKG-P4-1-1",
        "title": "S / Ink",
        "options": {
          "Size": "S",
          "Color": "Ink"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-2-0",
        "sku": "PKG-P4-2-0",
        "title": "M / Blush",
        "options": {
          "Size": "M",
          "Color": "Blush"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-2-1",
        "sku": "PKG-P4-2-1",
        "title": "M / Ink",
        "options": {
          "Size": "M",
          "Color": "Ink"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-3-0",
        "sku": "PKG-P4-3-0",
        "title": "L / Blush",
        "options": {
          "Size": "L",
          "Color": "Blush"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-3-1",
        "sku": "PKG-P4-3-1",
        "title": "L / Ink",
        "options": {
          "Size": "L",
          "Color": "Ink"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-4-0",
        "sku": "PKG-P4-4-0",
        "title": "XL / Blush",
        "options": {
          "Size": "XL",
          "Color": "Blush"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      },
      {
        "id": "p4-4-1",
        "sku": "PKG-P4-4-1",
        "title": "XL / Ink",
        "options": {
          "Size": "XL",
          "Color": "Ink"
        },
        "price": 1599,
        "mrp": 1599,
        "stock": 25
      }
    ]
  },
  {
    "id": "p5",
    "preview": true,
    "slug": "sand-linen-co-ord-set",
    "name": "Sand Linen Co-ord Set",
    "category": "Co-ords",
    "price": 1899,
    "mrp": 1899,
    "badge": "Sample",
    "tone": "#eadedb",
    "glyph": "\u2727",
    "image": "/images/clothing/sand-linen-co-ord-set.svg",
    "images": [
      {"url": "/images/clothing/sand-linen-co-ord-set.svg", "alt": "Sand Linen Co-ord Set — sample style illustration"},
      {"url": "/images/clothing/sand-linen-co-ord-set-detail.svg", "alt": "Sand Linen Co-ord Set — close-up of sample garment illustration"}
    ],
    "productType": "apparel",
    "options": [
      {
        "name": "Size",
        "values": [
          "XS",
          "S",
          "M",
          "L",
          "XL"
        ]
      },
      {
        "name": "Color",
        "values": [
          "Sand",
          "Olive"
        ]
      }
    ],
    "variants": [
      {
        "id": "p5-0-0",
        "sku": "PKG-P5-0-0",
        "title": "XS / Sand",
        "options": {
          "Size": "XS",
          "Color": "Sand"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-0-1",
        "sku": "PKG-P5-0-1",
        "title": "XS / Olive",
        "options": {
          "Size": "XS",
          "Color": "Olive"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-1-0",
        "sku": "PKG-P5-1-0",
        "title": "S / Sand",
        "options": {
          "Size": "S",
          "Color": "Sand"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-1-1",
        "sku": "PKG-P5-1-1",
        "title": "S / Olive",
        "options": {
          "Size": "S",
          "Color": "Olive"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-2-0",
        "sku": "PKG-P5-2-0",
        "title": "M / Sand",
        "options": {
          "Size": "M",
          "Color": "Sand"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-2-1",
        "sku": "PKG-P5-2-1",
        "title": "M / Olive",
        "options": {
          "Size": "M",
          "Color": "Olive"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-3-0",
        "sku": "PKG-P5-3-0",
        "title": "L / Sand",
        "options": {
          "Size": "L",
          "Color": "Sand"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-3-1",
        "sku": "PKG-P5-3-1",
        "title": "L / Olive",
        "options": {
          "Size": "L",
          "Color": "Olive"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-4-0",
        "sku": "PKG-P5-4-0",
        "title": "XL / Sand",
        "options": {
          "Size": "XL",
          "Color": "Sand"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      },
      {
        "id": "p5-4-1",
        "sku": "PKG-P5-4-1",
        "title": "XL / Olive",
        "options": {
          "Size": "XL",
          "Color": "Olive"
        },
        "price": 1899,
        "mrp": 1899,
        "stock": 25
      }
    ]
  },
  {
    "id": "p6",
    "preview": true,
    "slug": "plum-relaxed-co-ord-set",
    "name": "Plum Relaxed Co-ord Set",
    "category": "Co-ords",
    "price": 1699,
    "mrp": 1699,
    "badge": "Sample",
    "tone": "#eadedb",
    "glyph": "\u2727",
    "image": "/images/clothing/plum-relaxed-co-ord-set.svg",
    "images": [
      {"url": "/images/clothing/plum-relaxed-co-ord-set.svg", "alt": "Plum Relaxed Co-ord Set — sample style illustration"},
      {"url": "/images/clothing/plum-relaxed-co-ord-set-detail.svg", "alt": "Plum Relaxed Co-ord Set — close-up of sample garment illustration"}
    ],
    "productType": "apparel",
    "options": [
      {
        "name": "Size",
        "values": [
          "XS",
          "S",
          "M",
          "L",
          "XL"
        ]
      },
      {
        "name": "Color",
        "values": [
          "Plum",
          "Black"
        ]
      }
    ],
    "variants": [
      {
        "id": "p6-0-0",
        "sku": "PKG-P6-0-0",
        "title": "XS / Plum",
        "options": {
          "Size": "XS",
          "Color": "Plum"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-0-1",
        "sku": "PKG-P6-0-1",
        "title": "XS / Black",
        "options": {
          "Size": "XS",
          "Color": "Black"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-1-0",
        "sku": "PKG-P6-1-0",
        "title": "S / Plum",
        "options": {
          "Size": "S",
          "Color": "Plum"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-1-1",
        "sku": "PKG-P6-1-1",
        "title": "S / Black",
        "options": {
          "Size": "S",
          "Color": "Black"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-2-0",
        "sku": "PKG-P6-2-0",
        "title": "M / Plum",
        "options": {
          "Size": "M",
          "Color": "Plum"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-2-1",
        "sku": "PKG-P6-2-1",
        "title": "M / Black",
        "options": {
          "Size": "M",
          "Color": "Black"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-3-0",
        "sku": "PKG-P6-3-0",
        "title": "L / Plum",
        "options": {
          "Size": "L",
          "Color": "Plum"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-3-1",
        "sku": "PKG-P6-3-1",
        "title": "L / Black",
        "options": {
          "Size": "L",
          "Color": "Black"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-4-0",
        "sku": "PKG-P6-4-0",
        "title": "XL / Plum",
        "options": {
          "Size": "XL",
          "Color": "Plum"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      },
      {
        "id": "p6-4-1",
        "sku": "PKG-P6-4-1",
        "title": "XL / Black",
        "options": {
          "Size": "XL",
          "Color": "Black"
        },
        "price": 1699,
        "mrp": 1699,
        "stock": 25
      }
    ]
  },
  {
    "id": "p7",
    "preview": true,
    "slug": "ivory-cotton-saree",
    "name": "Ivory Cotton Saree",
    "category": "Sarees",
    "price": 1199,
    "mrp": 1199,
    "badge": "Sample",
    "tone": "#eadedb",
    "glyph": "\u2727",
    "image": "/images/clothing/ivory-cotton-saree.svg",
    "images": [
      {"url": "/images/clothing/ivory-cotton-saree.svg", "alt": "Ivory Cotton Saree — sample style illustration"},
      {"url": "/images/clothing/ivory-cotton-saree-detail.svg", "alt": "Ivory Cotton Saree — close-up of sample garment illustration"}
    ],
    "productType": "apparel",
    "options": [
      {
        "name": "Size",
        "values": [
          "One size"
        ]
      },
      {
        "name": "Color",
        "values": [
          "Ivory"
        ]
      }
    ],
    "variants": [
      {
        "id": "p7-0-0",
        "sku": "PKG-P7-0-0",
        "title": "One size / Ivory",
        "options": {
          "Size": "One size",
          "Color": "Ivory"
        },
        "price": 1199,
        "mrp": 1199,
        "stock": 25
      }
    ]
  },
  {
    "id": "p8",
    "preview": true,
    "slug": "rose-festive-saree",
    "name": "Rose Festive Saree",
    "category": "Sarees",
    "price": 2199,
    "mrp": 2199,
    "badge": "Sample",
    "tone": "#eadedb",
    "glyph": "\u2727",
    "image": "/images/clothing/rose-festive-saree.svg",
    "images": [
      {"url": "/images/clothing/rose-festive-saree.svg", "alt": "Rose Festive Saree — sample style illustration"},
      {"url": "/images/clothing/rose-festive-saree-detail.svg", "alt": "Rose Festive Saree — close-up of sample garment illustration"}
    ],
    "productType": "apparel",
    "options": [
      {
        "name": "Size",
        "values": [
          "One size"
        ]
      },
      {
        "name": "Color",
        "values": [
          "Rose",
          "Maroon"
        ]
      }
    ],
    "variants": [
      {
        "id": "p8-0-0",
        "sku": "PKG-P8-0-0",
        "title": "One size / Rose",
        "options": {
          "Size": "One size",
          "Color": "Rose"
        },
        "price": 2199,
        "mrp": 2199,
        "stock": 25
      },
      {
        "id": "p8-0-1",
        "sku": "PKG-P8-0-1",
        "title": "One size / Maroon",
        "options": {
          "Size": "One size",
          "Color": "Maroon"
        },
        "price": 2199,
        "mrp": 2199,
        "stock": 25
      }
    ]
  }
];
export const categories = [["Kurtas & Sets","Easy silhouettes, rooted in everyday comfort","✧","#d6b7b0"],["Sarees","Graceful drapes for memorable moments","◇","#eadbc8"],["Dresses","Modern shapes with an effortless feel","◒","#c2c9b8"],["Co-ords","Considered pairings, ready to wear","⬡","#b99aa9"]] as const;
export const money=(value:number)=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(value);
export const productTypeTemplates:Record<ProductType,{label:string;description:string;options:VariantOption[]}>= {
 standard:{label:"One-size garment",description:"One SKU without selectable sizes or colours",options:[]},
 apparel:{label:"Apparel / Dress",description:"Letter sizing with optional colours",options:[{name:"Size",values:["XS","S","M","L","XL","XXL"]},{name:"Color",values:["Black","White","Navy"]}]},
 custom:{label:"Custom clothing options",description:"Create garment option groups and values",options:[{name:"Option",values:["Value 1","Value 2"]}]},
};
