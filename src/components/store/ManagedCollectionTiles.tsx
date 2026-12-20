import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import type { PublishedCollection } from "../../../commerce-api/src/managed-collection-contract";
import "./managed-collections.css";

export function ManagedCollectionTiles({ collections }: { collections: PublishedCollection[] }) {
  return <div className="managed-collection-tiles">
    {collections.map(collection => <article className="managed-collection-tile" key={collection.slug}>
      <Link to="/collections/$slug" params={{ slug: collection.slug }}>
        {collection.imageUrl && <img src={collection.imageUrl} alt={collection.imageAlt} loading="lazy" />}
        <div><h2>{collection.title}</h2><ArrowRight aria-hidden="true" /></div>
      </Link>
    </article>)}
  </div>;
}
