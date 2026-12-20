import { createFileRoute, notFound } from "@tanstack/react-router";
import { StorePage } from "@/components/store/StoreHeader";
import { loadContentPage } from "@/lib/content-page";
import { pageSeo } from "@/lib/seo";
import { builtInHelpPage } from "@/lib/store-help-copy";

export const Route = createFileRoute("/pages/$slug")({
  loader: async ({ params }) => {
    if (params.slug.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(params.slug)) throw notFound();
    const page = await loadContentPage(params.slug) ?? builtInHelpPage(params.slug);
    if (!page) throw notFound();
    return page;
  },
  component: PublishedPage,
  head: ({ loaderData: page }) => page ? pageSeo(
    `/pages/${page.slug}`, page.seoTitle || `${page.title} | pikaanghana`, page.seoDescription || page.body.replace(/\s+/g, " ").slice(0, 160),
  ) : { meta: [{ title: "Page not found | pikaanghana" }, { name: "robots", content: "noindex, nofollow" }] },
});

function PublishedPage() {
  const page = Route.useLoaderData();
  return <StorePage>
    <main className="information-page">
      <header><h1>{page.title}</h1></header>
      <section aria-label={page.title}>
        {page.body.split(/\n\s*\n/).map((paragraph, index) => <p key={index} className="whitespace-pre-line break-words">{paragraph}</p>)}
      </section>
      {(page.slug === "about" || page.slug === "faq") && <nav className="theme-help-links" aria-label="Shop help">
        <a href="/shop">Shop clothing</a><a href="/contact">Contact</a><a href="/track">Track order</a>
        <a href="/shipping-returns">Shipping and returns</a>
      </nav>}
    </main>
  </StorePage>;
}
