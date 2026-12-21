import { createFileRoute, notFound } from "@tanstack/react-router";
import { StorePage } from "@/components/store/StoreHeader";
import { loadContentPage, localJournalAvailable, type ContentPageCopy } from "@/lib/content-page";
import { pageSeo } from "@/lib/seo";
import { builtInHelpPage } from "@/lib/store-help-copy";
import { ContentBlocks } from "@/components/store/ContentBlocks";
import { StoreJournalComments, StoreJournalIndex } from "@/components/store/StoreJournal";
import { useStorefrontTranslation } from "@/lib/storefront-language";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { formatStoreDate } from "../../commerce-api/src/locale-presentation";

export const Route = createFileRoute("/pages/$slug")({
  loader: async ({ params, context }): Promise<(ContentPageCopy & { slug: string; publishedAt?: string }) | null> => {
    if (params.slug.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(params.slug)) throw notFound();
    const page = await loadContentPage(params.slug) ?? builtInHelpPage(params.slug);
    if (!page && params.slug === "journal" && localJournalAvailable(context.hostname)) return null;
    if (!page) throw notFound();
    return page;
  },
  component: PublishedPage,
  head: ({ loaderData: page, params }) => page ? pageSeo(
    `/pages/${page.slug}`, page.seoTitle || `${page.title} | pikaanghana`, page.seoDescription || page.body.replace(/\s+/g, " ").slice(0, 160),
  ) : page === null && params.slug === "journal" ? pageSeo("/pages/journal", "pikaanghana journal", "Store stories and style guides from pikaanghana") : { meta: [{ title: "Page not found | pikaanghana" }, { name: "robots", content: "noindex, nofollow" }] },
});

function PublishedPage() {
  const page = Route.useLoaderData();
  const translation = useStorefrontTranslation("PAGE", page?.publishedAt ? page.slug : undefined);
  const presentation = useStorefrontConfig();
  if (!page) return <StorePage><StoreJournalIndex /></StorePage>;
  const title = translation.copy?.title || page.title;
  return <StorePage>
    <main className="information-page">
      <header><h1 lang={translation.lang}>{title}</h1></header>
      {page.blog && <p><a href="/pages/journal">Journal</a> · <span className="journal-labels">{page.blog.category}</span>{page.publishedAt && <> · <time dateTime={page.publishedAt}>{formatStoreDate(page.publishedAt, presentation)}</time></>}</p>}
      <section aria-label={title} lang={translation.lang}>
        {(translation.copy?.description || page.body).split(/\n\s*\n/).map((paragraph, index) => <p key={index} className="whitespace-pre-line break-words">{paragraph}</p>)}
      </section>
      {page.blocks && <ContentBlocks blocks={page.blocks} />}
      {page.blog && <StoreJournalComments key={page.slug} slug={page.slug} />}
      {(page.slug === "about" || page.slug === "faq") && <nav className="theme-help-links" aria-label="Shop help">
        <a href="/shop">Shop clothing</a><a href="/contact">Contact</a><a href="/track">Track order</a>
        <a href="/shipping-returns">Shipping and returns</a>
      </nav>}
    </main>
  </StorePage>;
}
