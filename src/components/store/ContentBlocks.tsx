import { videoPath, youtubeId, type ContentBlock } from "../../../commerce-api/src/content-layout-contract";

export function ContentBlocks({ blocks, preview = false }: { blocks: ContentBlock[]; preview?: boolean }) {
  return <div className="store-content-blocks">
    {blocks.map(block => {
      if (block.kind === "VIDEO" || block.kind === "YOUTUBE") {
        const id = block.kind === "YOUTUBE" && youtubeId(block.video ?? "");
        const autoplay = !preview && Boolean(block.autoplay);
        const muted = block.muted ?? true;
        if (!id && (block.kind !== "VIDEO" || !videoPath.test(block.video ?? ""))) return null;
        return <figure key={block.id}>
          {id ? <iframe loading="lazy" title={block.heading || "YouTube video"}
            style={{width:"100%", aspectRatio:"16 / 9", border:0, display:"block"}}
            src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=${Number(autoplay)}&mute=${Number(muted)}&playsinline=1&controls=1`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
            : <video controls playsInline muted={muted} autoPlay={autoplay} preload="metadata" src={block.video}
              aria-label={block.heading || "Video"} style={{width:"100%", maxHeight:"80vh", display:"block"}} />}
          {block.heading && <figcaption>{block.heading}</figcaption>}
        </figure>;
      }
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
