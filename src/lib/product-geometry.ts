type Point = [number, number, number];
type Face = [number, number, number];
export type ProductGeometry = { points: Point[]; faces: Face[] };
export const productGeometryByteLimit = 1_048_576;

export function parseProductGeometry(source: string): ProductGeometry {
  const points: Point[] = [];
  const faces: Face[] = [];
  const invalid = () => new Error("This 3D model could not be displayed.");
  if (source.length > productGeometryByteLimit) throw invalid();
  for (const line of source.split(/\r?\n/)) {
    const [kind, ...parts] = line.trim().split(/\s+/);
    if (kind === "v") {
      const [x, y, z] = parts.map(Number);
      if (x === undefined || y === undefined || z === undefined || ![x, y, z].every(value => Number.isFinite(value) && Math.abs(value) <= 1e9) || points.length >= 2000) throw invalid();
      points.push([x, y, z]);
    } else if (kind === "f") {
      const vertices = parts.map(part => Number(part.split("/", 1)[0]));
      if (vertices.length < 3 || vertices.length > 8 || vertices.some(index => !Number.isSafeInteger(index) || index < 1 || index > points.length)) throw invalid();
      for (let index = 1; index < vertices.length - 1; index++) {
        if (faces.length >= 2400) throw invalid();
        faces.push([vertices[0]! - 1, vertices[index]! - 1, vertices[index + 1]! - 1]);
      }
    }
  }
  if (!faces.length || !points.length) throw invalid();
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const point of points) point.forEach((value, index) => { min[index] = Math.min(min[index]!, value); max[index] = Math.max(max[index]!, value); });
  const radius = Math.max(...max.map((value, index) => (value - min[index]!) / 2));
  if (radius < 1e-12) throw invalid();
  const center = min.map((value, index) => (value + max[index]!) / 2);
  return { points: points.map(([x, y, z]) => [(x - center[0]!) / radius, (y - center[1]!) / radius, (z - center[2]!) / radius]), faces };
}

export async function readProductGeometry(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: "omit", redirect: "error" });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > productGeometryByteLimit) throw new Error("Unable to load 3D model.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let source = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > productGeometryByteLimit) { await reader.cancel(); throw new Error("This 3D model exceeds the viewer limit."); }
      source += decoder.decode(value, { stream: true });
    }
    return parseProductGeometry(source + decoder.decode());
  } finally { reader.releaseLock(); }
}
