export type CatalogCategory = { id: string; name: string; slug: string; parentId: string | null };
export type PublicCatalogCategory = CatalogCategory & { hasProducts: boolean };
export type CatalogCategoryTreeNode = PublicCatalogCategory & { children: CatalogCategoryTreeNode[] };
export const catalogCategoryHandle = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");

export function categoryTree(rows: PublicCatalogCategory[]): CatalogCategoryTreeNode[] {
  const byId = new Map(rows.map(row => [row.id, { ...row, children: [] } as CatalogCategoryTreeNode]));
  const roots: CatalogCategoryTreeNode[] = [];
  for (const row of byId.values()) {
    const parent = row.parentId && byId.get(row.parentId);
    if (parent) parent.children.push(row);
    else roots.push(row);
  }
  return roots;
}
