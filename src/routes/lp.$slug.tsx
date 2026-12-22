import { createFileRoute, notFound } from "@tanstack/react-router";
import { PublishedContent } from "@/components/store/PublishedContent";
import { loadContentPage } from "@/lib/content-page";
import { pageSeo } from "@/lib/seo";

export const Route = createFileRoute("/lp/$slug")({
  loader: async ({ params }) => {
    if (params.slug.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(params.slug)) throw notFound();
    const page = await loadContentPage(params.slug);
    if (!page?.landing) throw notFound();
    return page;
  },
  head: ({ loaderData: page }) => page ? pageSeo(
    `/lp/${page.slug}`, page.seoTitle || `${page.title} | pikaanghana`, page.seoDescription || page.landing!.description,
  ) : { meta: [{ name: "robots", content: "noindex, nofollow" }] },
  component: LandingPage,
});

function LandingPage() {
  return <PublishedContent page={Route.useLoaderData()} />;
}
