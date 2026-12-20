export type CategoryFacet = { name: string; source: "VARIANT" | "PRODUCT" };
export type CategoryFacetRecord = { revision: number; facets: CategoryFacet[] };
export type PublicCategoryFacets = { category: string; facets: CategoryFacet[] };
