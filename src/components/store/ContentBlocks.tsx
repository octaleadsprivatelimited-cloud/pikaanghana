import type { ContentBlock } from "../../../commerce-api/src/content-layout-contract";

export function ContentBlocks({ blocks, preview = false }: { blocks: ContentBlock[]; preview?: boolean }) {
  return <div className="store-content-blocks">
    {blocks.map(block => {
      if (block.kind === "IMAGE") return block.image && <figure key={block.id}>
        <img src={block.image} alt={block.alt} loading="lazy" decoding="async" />
        {(block.heading || block.text) && <figcaption>{block.heading || block.text}</figcaption>}
      </figure>;
      if (block.kind === "LINK") return <div key={block.id}>
        {block.href && (preview ? <span className="btn outline">{block.heading}</span> : <a className="btn outline" href={block.href}>{block.heading}</a>)}
        {block.text && <p>{block.text}</p>}
      </div>;
      if (block.kind === "QUOTE") return <blockquote key={block.id}>
        <p className="whitespace-pre-line">{block.text}</p>{block.heading && <cite>{block.heading}</cite>}
      </blockquote>;
      return <section key={block.id}>
        {block.heading && <h2>{block.heading}</h2>}
        <p className="whitespace-pre-line break-words">{block.text}</p>
      </section>;
    })}
  </div>;
}
