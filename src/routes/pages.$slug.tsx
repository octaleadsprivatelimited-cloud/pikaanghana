import { PublishedContent } from "@/components/store/PublishedContent";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { loadContentPage, localJournalAvailable, type ContentPageCopy } from "@/lib/content-page";
import { pageSeo } from "@/lib/seo";
import { builtInHelpPage } from "@/lib/store-help-copy";

export const Route = createFileRoute("/pages/$slug")({
  loader: async ({ params, context }): Promise<(ContentPageCopy & { slug: string; publishedAt?: string }) | null> => {
    if (params.slug.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(params.slug)) throw notFound();
    const published = await loadContentPage(params.slug);
    if (published?.landing) throw redirect({ to: "/lp/$slug", params: { slug: published.slug }, search: true, statusCode: 301, replace: true });
    const page = published ?? builtInHelpPage(params.slug);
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
  return <PublishedContent page={page} />;
}
