import { sameSize, type CarpetSize } from "@repo/shared/carpets";
import { statement } from "@repo/shared/db";
import {
  carpetConfig,
  itemConfig,
  type CarpetStarState,
  type ItemStarState,
  type Star,
} from "@repo/shared/layouts";
import { isPose } from "./carpets";
import { db } from "./db";

// A request the caller can fix, answered with a 400.
export class StarError extends Error {}

const isVec3 = (v: unknown): v is [number, number, number] =>
  Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

const stored = (row: Star & { layoutId: string }): Star => {
  const { layoutId: _layoutId, ...star } = row;
  return star;
};

export const listStars = async (layout: string) =>
  (await db.stars.where("layoutId", layout)).map(stored);

// Stars a copy as the client shows it, since a furniture copy may not have reached the server yet. A config that is
// already starred moves its star to this copy instead, which is also how putting a star back under a new key keeps it.
export async function putStar(
  body: { kind?: unknown; productId?: unknown; link?: unknown; state?: unknown },
  layout: string,
): Promise<Star> {
  const { kind, productId } = body;
  if (typeof productId !== "string") throw new StarError("Expected productId");
  let fields: Omit<Star, "id" | "createdAt">;
  if (kind === "item") {
    const state = body.state as Partial<ItemStarState> | undefined;
    if (typeof body.link !== "string") throw new StarError("Expected link: the placement's key");
    if (!isVec3(state?.position) || !isVec3(state.rotation))
      throw new StarError("Expected state: the copy's position, rotation and variant");
    const item = await db.catalog.get(productId);
    if (!item) throw new StarError(`No catalog item ${productId}`);
    const variant = typeof state.variant === "string" ? state.variant : item.variant;
    if (variant !== null && !item.variants.some((v) => v.id === variant))
      throw new StarError(`${item.name} has no look ${variant}`);
    fields = {
      kind,
      productId,
      config: itemConfig(variant),
      link: body.link,
      state: { position: state.position, rotation: state.rotation, variant },
    };
  } else if (kind === "carpet") {
    const state = body.state as Partial<CarpetStarState> | undefined;
    const carpet = await db.carpets.get(productId);
    if (!carpet) throw new StarError(`No carpet ${productId}`);
    const look = carpet.variants.find((v) => v.id === state?.variant);
    const size = look?.sizes.find((s) => sameSize(s, (state?.size ?? {}) as CarpetSize));
    if (!look || !size || !isPose(state?.placement))
      throw new StarError(
        "Expected state: the rug's look, a size it is sold in, and where it lies",
      );
    const starred = { variant: look.id, size, placement: state.placement };
    fields = { kind, productId, config: carpetConfig(starred), link: null, state: starred };
  } else throw new StarError("Expected kind: item or carpet");
  const [[row]] = await db.sql([
    statement(
      `INSERT INTO stars (id, layoutId, kind, productId, config, link, state, createdAt) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
      ON CONFLICT (layoutId, kind, productId, config) DO UPDATE SET link = excluded.link, state = excluded.state
      RETURNING id, createdAt`,
      crypto.randomUUID(),
      layout,
      fields.kind,
      fields.productId,
      fields.config,
      fields.link,
      JSON.stringify(fields.state),
      new Date().toISOString(),
    ),
  ]);
  return { ...fields, id: row!.id as string, createdAt: row!.createdAt as string } as Star;
}

export async function removeStar(id: string, layout: string) {
  await db.sql([statement("DELETE FROM stars WHERE id = ?1 AND layoutId = ?2", id, layout)]);
}

// A copy left on its item's default look has no variant of its own; its star keys that look by id.
export const followPlacement = (
  layout: string,
  key: string,
  { itemId, position, rotation, variant }: ItemStarState & { itemId: string },
) =>
  statement(
    `UPDATE stars SET state = json_object('position', json(?1), 'rotation', json(?2), 'variant', NULLIF(config, ''))
    WHERE layoutId = ?3 AND kind = 'item' AND link = ?4 AND productId = ?6
      AND config = COALESCE(?5, (SELECT variant FROM catalog_items WHERE id = ?6), '')`,
    JSON.stringify(position),
    JSON.stringify(rotation),
    layout,
    key,
    variant,
    itemId,
  );

// Only a rug on the floor moves its star: one taken up leaves the star where it last lay.
export const followCarpet = (layout: string, carpetId: string, state: CarpetStarState) =>
  statement(
    "UPDATE stars SET state = ?1 WHERE layoutId = ?2 AND kind = 'carpet' AND productId = ?3 AND config = ?4",
    JSON.stringify(state),
    layout,
    carpetId,
    carpetConfig(state),
  );
