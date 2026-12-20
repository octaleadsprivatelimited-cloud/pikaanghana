import { useEffect, useRef, useState } from "react";
import { readProductGeometry, type ProductGeometry } from "@/lib/product-geometry";

export function ProductModelViewer({ url, name }: { url: string; name: string }) {
  const [model, setModel] = useState<ProductGeometry>();
  const [angle, setAngle] = useState(Math.PI / 5);
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => { controller.abort(); setError(true); }, 8000);
    void readProductGeometry(url, controller.signal).then(setModel).catch(() => { if (!controller.signal.aborted) setError(true); }).finally(() => window.clearTimeout(timeout));
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [url]);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!model || !element || !context) return;
    const center = element.width / 2;
    const size = center * 0.56 * zoom;
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const points = model.points.map(([x, y, z]) => {
      const depth = x * sin + z * cos;
      return { x: center + (x * cos - z * sin) * size, y: center - (y * 0.92 + depth * 0.35) * size, z: depth * 0.92 - y * 0.35 };
    });
    const facets = model.faces.map(([first, second, third]) => [points[first]!, points[second]!, points[third]!] as const)
      .sort((a, b) => a[0].z + a[1].z + a[2].z - b[0].z - b[1].z - b[2].z);
    context.clearRect(0, 0, element.width, element.height);
    for (const [a, b, c] of facets) {
      const shade = Math.round(43 + Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / (size * size) * 16);
      context.fillStyle = `hsl(355 24% ${Math.min(shade, 75)}%)`;
      context.strokeStyle = "#372932";
      context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.lineTo(c.x, c.y); context.closePath(); context.fill(); context.stroke();
    }
  }, [angle, model, zoom]);

  if (error) return <p className="product-model-viewer" role="status">The 3D model is currently unavailable.</p>;
  return <div className="product-model-viewer">
    {!model ? <p role="status">Loading 3D model…</p> : <>
      <canvas ref={canvas} width={480} height={480} role="img" aria-label={name} />
      <div className="product-model-controls" role="group" aria-label="3D model controls">
        <button type="button" onClick={() => setAngle(value => value - Math.PI / 12)}>Rotate left</button>
        <button type="button" onClick={() => setAngle(value => value + Math.PI / 12)}>Rotate right</button>
        <label>Zoom<input type="range" min={0.6} max={1.3} step={0.1} value={zoom} onChange={event => setZoom(Number(event.target.value))} /></label>
      </div>
    </>}
  </div>;
}
