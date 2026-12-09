// Which of a furniture listing's combinations become the item's looks, kept apart from the import so it can be tested
// without the runner's tools.
import type { Variations } from "./catalog";
import { slug } from "./slug";

type Combo = Variations["combos"][number];

export type ListedLook = {
  id: string;
  name: string;
  values: string[];
  shape: string;
  finish: string;
  combo: Combo;
};

// Each look captures its own page, so a listing that sells hundreds of combinations keeps the ones closest to the page's.
export const MAX_LOOKS = 100;

// One look per combination the listing sells, sizes included: each gets its own model. `lookDims` are the dimensions
// that change only the look (color, fabric, finish); the others change the size or shape. The page's own look comes first, then
// the closest ones (most values in common with it), so the builds queued in this order show what was pasted first. Null
// when the listing sells one.
export function listedLooks(
  variations: Variations,
  lookDims: number[],
): { current: ListedLook; looks: ListedLook[]; label: string } | null {
  const current =
    variations.combos.find((c) => c.url === variations.current) ?? variations.combos[0]!;
  const shared = (c: Combo) =>
    c === current ? Infinity : c.values.filter((v, i) => v === current.values[i]).length;
  const named = new Map<string, Combo>();
  for (const combo of variations.combos) {
    const name = combo.values.join(" / ");
    if (name && !named.has(name)) named.set(name, combo);
  }
  const looks: ListedLook[] = [];
  for (const [name, combo] of [...named]
    .toSorted(([a, x], [b, y]) => shared(y) - shared(x) || a.localeCompare(b))
    .slice(0, MAX_LOOKS)) {
    const base = slug(name) || "look";
    let id = base;
    for (let n = 2; looks.some((l) => l.id === id); n++) id = `${base}-${n}`;
    const pick = (isLook: boolean) =>
      combo.values.filter((_, i) => lookDims.includes(i) === isLook).join(" / ");
    looks.push({ id, name, values: combo.values, shape: pick(false), finish: pick(true), combo });
  }
  if (looks.length < 2) return null;
  return { current: looks[0]!, looks, label: variations.dimensions.join(" / ") };
}
