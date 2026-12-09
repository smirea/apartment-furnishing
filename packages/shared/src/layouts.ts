import type { CarpetPose, CarpetSize } from "./carpets";
import type { Placement } from "./items";

// A layout is one arrangement of the apartment: its placements, fixture picks, TV, carpets on the floor, and the
// products deleted from it. Imported products belong to every layout.
export type Layout = { id: string; name: string };

// `active` is the layout a client that names none gets, like the AR app: the one last picked in the web plan.
export type LayoutList = { active: string; layouts: Layout[] };

// The web plan names its layout on every request, so a save still in flight when it switches lands where it was made.
export const LAYOUT_HEADER = "x-layout";

// The first migration put the apartment as it was into this layout.
export const FIRST_LAYOUT = "main";

// Two links to the same listing, like an Amazon URL with or without its slug and tracking query, share a key.
export function productKey(url: string) {
  const u = new URL(url);
  const id =
    u.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/)?.[1] ??
    u.pathname.match(/\/ip\/(?:[^/]+\/)?(\d+)/)?.[1];
  return `${u.hostname.replace(/^www\./, "")}:${id ?? u.pathname}`;
}

// A product starred in one layout in one exact config (look, and a rug's size), with where it last stood: a layout
// has one star per product and config. A star follows its copy while the copy stays in its config, so switching the
// copy's color leaves the star where it was and switching back picks it up again. A furniture star's copy is the
// placement keyed `link`, which the star puts back under that key; a rug's is the rug, of which a layout has one.
export type ItemStarState = Pick<Placement, "position" | "rotation" | "variant">;
export type CarpetStarState = { variant: string; size: CarpetSize; placement: CarpetPose };
export type Star = { id: string; productId: string; config: string; createdAt: string } & (
  | { kind: "item"; link: string; state: ItemStarState }
  | { kind: "carpet"; link: null; state: CarpetStarState }
);

export const itemConfig = (variant: string | null) => variant ?? "";
export const carpetConfig = ({ variant, size }: Pick<CarpetStarState, "variant" | "size">) =>
  `${variant}|${Math.round(size.widthIn)}x${Math.round(size.lengthIn)}`;
