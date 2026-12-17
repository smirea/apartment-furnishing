import type { CatalogItem, Dimensions } from "@repo/shared/items";

export type ListedDimensions = { [K in keyof Dimensions]: number | null };

export function listedSize(
  listed: ListedDimensions,
): Pick<CatalogItem, "dimensions" | "partialDimensions"> {
  const known: Partial<Dimensions> = {};
  for (const axis of ["width", "height", "depth"] as const) {
    const n = listed[axis];
    if (n === null) continue;
    if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid listed ${axis}: ${n}`);
    known[axis] = n;
  }
  const { width, height, depth } = known;
  if (width && height && depth)
    return { dimensions: { width, height, depth }, partialDimensions: null };
  return { dimensions: null, partialDimensions: width || height || depth ? known : null };
}

export function sizeLine(d: Partial<Dimensions> | null, note?: string | null) {
  const size = [
    d?.width && `${d.width} in wide (left to right, seen from the front)`,
    d?.height && `${d.height} in tall`,
    d?.depth && `${d.depth} in deep`,
  ].filter(Boolean);
  if (size.length < 3) size.push("estimate missing dimensions from the photos");
  return size.join(", ") + (note ? `. ${note}` : "");
}
