export const MOUNTS = ["floor", "wall", "ceiling", "surface"] as const;
export type Mount = (typeof MOUNTS)[number];
export const isMount = (value: unknown): value is Mount => MOUNTS.includes(value as Mount);

// Hung on a wall, an item read as standing has no height to hang at; 48″ puts most art's center near eye level. Off a
// wall it rests on the floor or whatever is under it.
export const remount = (item: CatalogItem, mount: Mount): CatalogItem => ({
  ...item,
  mount,
  defaultElevationIn: mount === "wall" ? item.defaultElevationIn || 48 : 0,
});

export type CatalogItem = {
  id: string;
  url: string;
  importedAt: string;
  name: string;
  brand: string | null;
  price: number | null;
  currency: string;
  category: string;
  // High-level type the furniture list groups under, e.g. "Couches" or "Standing desks"; one Codex call names it
  // against the groups already in use so the list doesn't splinter.
  group: string | null;
  // Inches; width runs side to side as seen from the front.
  dimensions: Dimensions | null;
  // Measurements from an incomplete listing, kept until the model builder resolves the full size.
  partialDimensions: Partial<Dimensions> | null;
  dimensionsNote: string | null;
  weightLb: number | null;
  summary: string;
  highlights: string[];
  // How the item sits in a room, decided at import: drives snapping and the default height.
  mount: Mount;
  defaultElevationIn: number;
  // GLB node names to drop for that mount, e.g. a TV stand when wall mounted.
  removeNodes: string[];
  // Served by the API under /api/assets/<id>/.
  image: string | null;
  model: string | null;
  // `generated` models are procedural approximations Grok builds from the product photos when the listing has none.
  modelSource: "listing" | "generated" | null;
  // What the store calls the looks: Color, Finish, Size / Color. A look's `values` follow its " / "-separated parts.
  variantLabel: string;
  // Every configuration the listing sells (each size and color), the listing's own first. Empty when it sells one.
  variants: ItemVariant[];
  // The listing's own look, which `image`, `price` and `model` show; null when it sells one.
  variant: string | null;
};

export type Dimensions = { width: number; height: number; depth: number };

// One configuration of a product: a size, color, fabric or finish, or a combination. Looks of the same finish share a
// model across sizes that only scale it, drawn at each look's own dimensions; another finish, or a size that changes
// the parts, gets a model of its own, adapted by Grok from the listing's own look. Looks imported before sizes were
// looks (colors only, models recolored from the item's) have none of the optional fields.
export type ItemVariant = {
  id: string;
  name: string;
  url: string;
  price: number | null;
  // Null until the look's build captures its page, for stores that show a look's photo only there.
  image: string | null;
  // `#rrggbb` of the look's main material; null until its model is built.
  swatch: string | null;
  // Null for the listing's own look and until it is built, which show the item's model.
  model: string | null;
  // One per part of `variantLabel`.
  values?: string[];
  // The values that change the size or shape, joined, and those that change only color, fabric, finish or picture.
  shape?: string;
  finish?: string;
  // Whether this look's size is the listing's own look scaled, read by the item's build along with `dimensions`.
  scaled?: boolean;
  // Inches; null shows the item's. A look with its own draws its model stretched to them.
  dimensions?: Dimensions | null;
};

// What to count looks as: "3 colors", but "40 looks" for a label like Size / Color.
export const lookNoun = (variantLabel: string) =>
  variantLabel.includes(" / ") ? "look" : variantLabel;

// A look's model builds as `buildModel` of `<item id>/<look id>`; the item's own as `buildModel` of its id.
export const lookTarget = (itemId: string, lookId: string) => `${itemId}/${lookId}`;

// Looks that can share one model: the sizes of one finish that only scale it, or else one size and finish. The listing's
// own look is in its group. Null for looks imported before sizes were looks, which each build their own.
export function modelGroup(item: Pick<CatalogItem, "variant">, look: ItemVariant) {
  if (look.finish === undefined) return null;
  return look.id === item.variant || look.scaled
    ? `scaled|${look.finish}`
    : `${look.shape}|${look.finish}`;
}

// The looks without a model whose builds to queue once the item has its own: each whose group has a model to share,
// and the first of every other group, whose build queues the rest. So a Grok build per finish and per size that changes
// the parts, and a quick share for every other size.
export function looksToBuild(item: Pick<CatalogItem, "variant" | "variants">): ItemVariant[] {
  const group = (look: ItemVariant) => modelGroup(item, look) ?? look.id;
  const built = new Set(item.variants.filter((v) => v.id === item.variant || v.model).map(group));
  const first = new Set<string>();
  return item.variants.filter((look) => {
    if (look.id === item.variant || look.model) return false;
    const key = group(look);
    if (!built.has(key) && first.has(key)) return false;
    first.add(key);
    return true;
  });
}

export const itemVariant = (item: Pick<CatalogItem, "variants">, id: string | null) =>
  item.variants.find((v) => v.id === id) ?? null;

// The model a copy shows and the size it is drawn at: its look's once built, else the item's own. `stretch` scales
// each axis to the look's own dimensions, for a model shared by sizes that only scale it; otherwise the scale is
// uniform, set by the width. Such a size draws its finish's model as soon as that is built, before its own share lands.
export function placedModel(
  item: Pick<CatalogItem, "variant" | "variants" | "model" | "dimensions">,
  variant: string | null,
): { model: string | null; dimensions: Dimensions | null; stretch: boolean } {
  const own = { model: item.model, dimensions: item.dimensions, stretch: false };
  const look = itemVariant(item, variant);
  if (!look || look.id === item.variant) return own;
  if (look.model)
    return {
      model: look.model,
      dimensions: look.dimensions ?? item.dimensions,
      stretch: !!look.dimensions,
    };
  const group = modelGroup(item, look);
  const modelOf = (other: ItemVariant) => (other.id === item.variant ? item.model : other.model);
  const shared =
    group &&
    look.dimensions &&
    item.variants.find((o) => modelOf(o) && modelGroup(item, o) === group);
  return shared ? { model: modelOf(shared), dimensions: look.dimensions!, stretch: true } : own;
}

export type Job = ({ state: "queued" } | { state: "running" } | { state: "failed"; error: string }) & {
  preview?: string;
};

// What GET /api/catalog returns: the stored item plus any in-flight model build of it and of each look, by look id, and
// whether the server is still naming its group.
export type CatalogEntry = CatalogItem & {
  modelJob: Job | null;
  lookJobs: Record<string, Job>;
  grouping: boolean;
};

// One copy of a catalog item in the apartment. World units are feet, +x east, +z south,
// y is the height of the item's bottom. The model's front is +z before rotation.
export type Placement = {
  key: string;
  itemId: string;
  position: [x: number, y: number, z: number];
  // Euler XYZ in degrees; y = 90 faces east, -90 west, 180 north.
  rotation: [x: number, y: number, z: number];
  // The look this copy shows, one of the item's variants; null shows the listing's own.
  variant: string | null;
};

// A wall-panel product (wood slats and the like) imported for the living room's TV wall and column. Codex turns the
// listing photos into a seamless tile; three.js repeats it at real scale over whichever surfaces use it.
export type WallTexture = {
  id: string;
  url: string;
  importedAt: string;
  name: string;
  brand: string | null;
  // Per listing, which may be a pack of several panels.
  price: number | null;
  currency: string;
  panelsPerPack: number;
  // One panel as installed, in inches; height runs floor to ceiling for vertical slats.
  panel: { width: number; height: number; depth: number } | null;
  summary: string;
  // Product type the swatches group under, e.g. "Ultralight slats" or "Hexagon tiles"; one Codex call names them
  // across the whole collection so colorways of a line land together.
  group: string | null;
  image: string | null;
  texture: {
    map: string;
    normalMap: string;
    // Inches of wall one copy of the tile covers.
    repeat: { width: number; height: number };
    depthIn: number;
    note: string;
  } | null;
};

export type WallTextureEntry = WallTexture & { textureJob: Job | null };

export type FinishSurface = "tvWall" | "column";

// Panels to buy for a surface. Full-height columns of panels across the width; when the panel is shorter than the
// surface, the strips that top up each column are cut from shared panels.
export function panelsNeeded(
  panel: { width: number; height: number },
  area: { width: number; height: number },
) {
  const columns = Math.ceil(area.width / panel.width);
  const full = Math.floor(area.height / panel.height);
  const rest = area.height - full * panel.height;
  if (rest < 0.5) return columns * full;
  return columns * full + Math.ceil(columns / Math.floor(panel.height / rest));
}

// Where the living-room TV hangs: centered on the back (TV) wall's measured span, on the pillar wall centered between
// the column and the back wall, across the corner where those two walls meet, or facing the back wall from the balcony
// glass, centered between the balcony door and the south glass.
export const TV_PLACEMENTS = {
  backWall: "Back wall",
  pillarWall: "Pillar wall",
  corner: "Corner",
  balconyWindow: "Balcony window",
} as const;
export type TvPlacement = keyof typeof TV_PLACEMENTS;
export const isTvPlacement = (value: unknown): value is TvPlacement =>
  typeof value === "string" && Object.hasOwn(TV_PLACEMENTS, value);

// The living-room TV, always wall-mounted. Width and height are the source of truth; the diagonal and the aspect ratio
// are derived from them.
export type TvSettings = {
  visible: boolean;
  placement: TvPlacement;
  widthIn: number;
  heightIn: number;
  // Height of the screen's center above the floor.
  centerIn: number;
  // Forward tilt of the mount, top away from the wall.
  tiltDeg: number;
};

export const TV_RATIOS = [
  [16, 9],
  [21, 9],
  [4, 3],
] as const;

export const tvDiagonal = (tv: Pick<TvSettings, "widthIn" | "heightIn">) =>
  Math.hypot(tv.widthIn, tv.heightIn);

export function tvSize(diagonalIn: number, [w, h]: readonly [number, number]) {
  const k = diagonalIn / Math.hypot(w, h);
  return { widthIn: k * w, heightIn: k * h };
}

export const DEFAULT_TV: TvSettings = {
  visible: true,
  placement: "backWall",
  ...tvSize(98, [16, 9]),
  centerIn: 48,
  tiltDeg: 0,
};

// A TV whose size was read off a product page, kept so the TV panel can switch between candidates.
export type TvModel = {
  id: string;
  url: string;
  importedAt: string;
  name: string;
  brand: string | null;
  price: number | null;
  currency: string;
  // Served by the API under /api/assets/<id>/, like catalog photos.
  image: string | null;
  widthIn: number;
  heightIn: number;
};
