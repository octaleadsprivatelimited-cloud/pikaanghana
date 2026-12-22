import { LandingProducts } from "./LandingProducts";
import { StorePage } from "@/components/store/StoreHeader";
import { ContentBlocks } from "@/components/store/ContentBlocks";
import { StoreJournalComments, StoreJournalIndex } from "@/components/store/StoreJournal";
import { useStorefrontTranslation } from "@/lib/storefront-language";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { formatStoreDate } from "../../../commerce-api/src/locale-presentation";
import type { ContentPageCopy } from "@/lib/content-page";

export function PublishedContent({ page }: { page: (ContentPageCopy & { slug: string; publishedAt?: string }) | null }) {
  const translation = useStorefrontTranslation("PAGE", page?.publishedAt ? page.slug : undefined);
  const presentation = useStorefrontConfig();
  if (!page) return <StorePage><StoreJournalIndex /></StorePage>;
  const title = translation.copy?.title || page.title;
  return <StorePage>
    <main className={page.landing ? "information-page landing-page" : "information-page"}>
      <header>
        <h1 lang={translation.lang}>{title}</h1>
        {page.landing && <p>{page.landing.description}</p>}
      </header>
      {page.blog && <p><a href="/pages/journal">Journal</a> · <span className="journal-labels">{page.blog.category}</span>{page.publishedAt && <> · <time dateTime={page.publishedAt}>{formatStoreDate(page.publishedAt, presentation)}</time></>}</p>}
      <section aria-label={title} lang={translation.lang}>
        {(translation.copy?.description || page.body).split(/\n\s*\n/).map((paragraph, index) => <p key={index} className="whitespace-pre-line break-words">{paragraph}</p>)}
      </section>
      {page.blocks && <ContentBlocks blocks={page.blocks} />}
      {page.landing && <LandingProducts settings={page.landing} />}
      {page.blog && <StoreJournalComments key={page.slug} slug={page.slug} />}
      {(page.slug === "about" || page.slug === "faq") && <nav className="theme-help-links" aria-label="Shop help">
        <a href="/shop">Shop clothing</a><a href="/contact">Contact</a><a href="/track">Track order</a>
        <a href="/shipping-returns">Shipping and returns</a>
      </nav>}
    </main>
  </StorePage>;
}
