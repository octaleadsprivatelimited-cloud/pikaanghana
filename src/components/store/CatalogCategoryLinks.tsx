import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { commerceApi } from "@/lib/commerce-api";
import { storefrontPreview } from "@/lib/storefront-preview";
import { categoryTree, type CatalogCategoryTreeNode, type PublicCatalogCategory } from "../../../commerce-api/src/category-hierarchy-contract";

function Branch({ nodes }: { nodes: CatalogCategoryTreeNode[] }) {
  return <ul>{nodes.map(node => <li key={node.id}>
    {node.hasProducts ? <Link to="/shop" search={{ category: node.name }}>{node.name}</Link> : <span>{node.name}</span>}
    {node.children.length > 0 && <Branch nodes={node.children} />}
  </li>)}</ul>;
}

export function CatalogCategoryLinks() {
  const [categories, setCategories] = useState<PublicCatalogCategory[]>([]);
  useEffect(() => {
    if (storefrontPreview) return;
    const controller = new AbortController();
    void commerceApi<PublicCatalogCategory[]>("/api/v1/catalog/categories", { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setCategories(result);
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  const roots = categoryTree(categories);
  if (!roots.some(root => root.children.length)) return null;
  return <nav className="managed-category-directory" aria-label="Browse by category"><h2>Browse by category</h2><Branch nodes={roots} /></nav>;
}
