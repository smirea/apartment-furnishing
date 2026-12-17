// Listings without a 3D model get a procedural one: Grok studies the listing photos (including dimension diagrams),
// works out the real size, and writes a trimesh script (kept as model.py next to the GLB). Each other look (size,
// color) then gets its own model, adapted from that one to the look's photo and size.
import { statement } from "@repo/shared/db";
import {
  modelGroup,
  type CatalogItem,
  type Dimensions,
  type ItemVariant,
} from "@repo/shared/items";
import { productKey } from "@repo/shared/layouts";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { fetchPages, GALLERY_DIR, queueModels, storeLookPhoto } from "./catalog";
import { tracked } from "./children";
import { codex } from "./codex";
import { grok, GROK_MODEL } from "./grok";
import { sizeLine } from "./item-dimensions";
import { previewModel } from "./preview";
import { assets, db } from "./remote";
import { uploadModel } from "./usdz";

// Read per job so prompt edits apply without restarting the server.
const PROMPT_FILE = Bun.file(join(import.meta.dir, "model-prompt.md"));
const LOOK_PROMPT_FILE = Bun.file(join(import.meta.dir, "look-prompt.md"));
const MODEL_TOOLS = Bun.file(join(import.meta.dir, "model-tools.py"));
for (const file of [PROMPT_FILE, LOOK_PROMPT_FILE, MODEL_TOOLS])
  if (!(await file.exists())) throw new Error(`missing ${file.name}`);
// Shared so each run doesn't re-download numpy/trimesh. Under a temp folder, the only place outside its work folder
// Grok's sandbox lets it write; Codex's sandbox gets write access to it with --add-dir.
const UV_CACHE = join(tmpdir(), "apartment-runner-uv");

const CODEX_EFFORT = "medium";

// The sizes and configurations the listing sells besides its own, which the item's build sizes up in the same pass.
const otherShapes = (item: CatalogItem) => {
  const own = item.variants.find((v) => v.id === item.variant)?.shape;
  return [...new Set(item.variants.flatMap((v) => (v.shape && v.shape !== own ? [v.shape] : [])))];
};

function guidance(item: CatalogItem) {
  switch (item.category) {
    case "sofa":
    case "chair":
      return "Match seat count, chaise side and depth, arm and back profile. For reversible layouts follow the main photo. Use thick rounded cushions and connected upholstery. Exclude throw pillows. Backs run along -Z.";
    case "storage":
      return "Match shelves, doors, drawers and dividers at the pictured heights. For open shelving each shelf must remain accessible from the front. For open corner units, put back panels along the two walls and leave the front edge open. Use each tier’s labeled spans along both walls. Size the overall box to their maxima, including overhangs beyond the base.";
    case "table":
    case "desk":
      return "Match the tabletop outline, edge thickness, supports, leg clearance and drawer placement in the closed position.";
    case "bed":
      return "Match the frame, headboard and footboard, with the headboard at -Z. Exclude bedding and any mattress sold separately.";
    case "decor":
      return "For printed artwork, crop and rectify the clearest photo with Pillow and texture each front panel with its own portion. Preserve frame depth and panel spacing.";
    default:
      return "Preserve the distinctive outline, supports and visible pattern in the normal resting position.";
  }
}

async function prompt(item: CatalogItem, photos: string[]) {
  const own = item.variants.find((v) => v.id === item.variant);
  const shapes = otherShapes(item);
  return (await PROMPT_FILE.text())
    .replace("{{name}}", item.name)
    .replace("{{category}}", item.category)
    .replace("{{size}}", sizeLine(item.dimensions ?? item.partialDimensions, item.dimensionsNote))
    .replace("{{summary}}", item.summary)
    .replace("{{guidance}}", guidance(item))
    .replace("{{main}}", photos[0]!)
    .replace(
      "{{shapes}}",
      shapes.length
        ? `Model the pictured ${item.variantLabel} "${own?.name}". For each other configuration below use its exact name as a key in shapes with { "width": number, "height": number, "depth": number, "scaled": boolean }. Use chart then name, keeping unspecified depth. Set scaled true only for identical parts and layout with proportions within 10%.\n${shapes.map((s) => `- ${s}`).join("\n")}`
        : "",
    );
}

const isSize = (n: unknown): n is number => typeof n === "number" && n > 0 && n < 1000;
const round = (n: number) => Math.round(n * 10) / 10;
const readSize = (raw: any): Dimensions | null =>
  [raw?.width, raw?.height, raw?.depth].every(isSize)
    ? { width: round(raw.width), height: round(raw.height), depth: round(raw.depth) }
    : null;

type Built = {
  dimensions: Dimensions;
  dimensionsNote: string;
  swatch: string;
  shapes: Map<string, { dimensions: Dimensions; scaled: boolean }>;
};

async function readBuilt(path: string, expectShapes: string[] = []): Promise<Built> {
  const raw = await Bun.file(path)
    .json()
    .catch(() => null);
  const dimensions = readSize(raw);
  const shapes = new Map<string, { dimensions: Dimensions; scaled: boolean }>();
  for (const name of expectShapes) {
    const shape = raw?.shapes?.[name];
    const size = readSize(shape);
    if (size && typeof shape.scaled === "boolean")
      shapes.set(name, { dimensions: size, scaled: shape.scaled });
  }
  if (
    !dimensions ||
    typeof raw.note !== "string" ||
    !/^#[0-9a-f]{6}$/i.test(raw.swatch) ||
    shapes.size < expectShapes.length
  )
    throw new Error(`grok wrote no valid dimensions.json: ${JSON.stringify(raw)}`);
  return { dimensions, dimensionsNote: raw.note, swatch: raw.swatch.toLowerCase(), shapes };
}

// Downloads the item's photos into the work folder. Main photo first: it shows the colorway being bought, the gallery
// may include others.
export async function collectPhotos(id: string, work: string): Promise<string[]> {
  const files = await assets.list(`${id}/`);
  const main = files.find((f) => f.startsWith(`${id}/image.`));
  const gallery = files.filter((f) => f.startsWith(`${id}/${GALLERY_DIR}/`)).toSorted();
  const sources = [...(main ? [main] : []), ...gallery];
  if (!sources.length) throw new Error(`${id} has no product photos to model from`);
  return Promise.all(
    sources.map(async (src, i) => {
      const name = i === 0 ? `main${extname(src)}` : `gallery-${basename(src)}`;
      await Bun.write(join(work, name), await fetchAsset(src));
      return name;
    }),
  );
}

const assetPath = (url: string) =>
  decodeURIComponent(new URL(url, "http://x").pathname.replace(/^\/api\/assets\//, ""));

async function fetchAsset(path: string) {
  const res = await assets.get(path);
  if (!res) throw new Error(`${path} is missing from the bucket`);
  return new Uint8Array(await res.arrayBuffer());
}

async function expectOutputs(work: string, expect: string[], tool: string, failure: string | null) {
  const missing = [];
  for (const name of expect) if (!(await Bun.file(join(work, name)).exists())) missing.push(name);
  if (failure !== null || missing.length)
    throw new Error(
      `${tool} ended without ${missing.join(", ") || "success"}: ${(failure ?? "").slice(-1500)}`,
    );
}

// Codex runs in a scratch folder holding the photos, with network for uv, and writes its outputs there. Textures and
// carpets still build this way.
export async function runCodex(work: string, photos: string[], prompt: string, expect: string[]) {
  const { out, err, code } = await codex(
    [
      "-c",
      `model_reasoning_effort="${CODEX_EFFORT}"`,
      "-s",
      "workspace-write",
      "-c",
      "sandbox_workspace_write.network_access=true",
      "--add-dir",
      UV_CACHE,
      "-C",
      work,
      "-i",
      ...photos.map((p) => join(work, p)),
      "-o",
      join(work, "last-message.txt"),
    ],
    prompt,
    { UV_CACHE_DIR: UV_CACHE },
  );
  await expectOutputs(work, expect, `codex (exit ${code})`, code === 0 ? null : err || out);
}

async function runGrok(
  work: string,
  photos: string[],
  prompt: string,
  effort: "low" | "medium",
  log: (line: string) => void,
) {
  const start = performance.now();
  if (!photos.length) throw new Error("Missing model photos");
  await Bun.write(join(work, "model-tools.py"), MODEL_TOOLS);
  const proc = Bun.spawn(["uv", "run", "model-tools.py", ...photos], {
    cwd: work,
    env: { ...process.env, UV_CACHE_DIR: UV_CACHE },
    stdout: "ignore",
    stderr: "pipe",
  });
  const [status, stderr] = await tracked(
    proc,
    Promise.all([proc.exited, new Response(proc.stderr).text()]),
  );
  if (status !== 0) throw new Error(`Gallery preparation failed: ${stderr.slice(-600)}`);

  const { ok, code, message } = await grok(work, prompt, {
    effort,
    env: { UV_CACHE_DIR: UV_CACHE },
  });
  log(
    `grok: ${GROK_MODEL} ${effort} fast, ${Math.round((performance.now() - start) / 1000)}s in ${work}`,
  );
  await expectOutputs(
    work,
    ["model.glb", "build.py", "dimensions.json", "preview.png"],
    `grok (exit ${code})`,
    ok ? null : message,
  );
}

export async function generateModel(
  item: CatalogItem,
  log: (line: string) => void = () => {},
  jobId?: number,
): Promise<CatalogItem> {
  const work = await mkdtemp(join(tmpdir(), `model-${item.id}-`));
  const photos = await collectPhotos(item.id, work);
  if (jobId && !item.model)
    void previewModel(
      item,
      photos.map((p) => join(work, p)),
      jobId,
      log,
    );
  log(`grok: modeling ${item.id} from ${photos.length} photo(s) in ${work}`);
  const effort = item.model ? "medium" : "low";
  await runGrok(work, photos, await prompt(item, photos), effort, log);
  const { swatch, shapes, ...size } = await readBuilt(
    join(work, "dimensions.json"),
    otherShapes(item),
  );
  // Read before uploading, so a build of an item deleted meanwhile fails without leaving files behind.
  const current = await db.catalog.read(item.id);
  await assets.put(`${item.id}/model.py`, await Bun.file(join(work, "build.py")).text());
  const model = await uploadModel(item.id, await Bun.file(join(work, "model.glb")).bytes());
  // The other looks were adapted from the old model. A look of the listing's own size is the same size, so a scale.
  const own = current.variants.find((v) => v.id === current.variant)?.shape;
  const variants = current.variants.map((v): ItemVariant => {
    const shape = v.shape === undefined ? undefined : shapes.get(v.shape);
    const same = v.shape !== undefined && v.shape === own;
    return {
      ...v,
      model: null,
      swatch: v.id === current.variant ? swatch : null,
      dimensions: same ? size.dimensions : (shape?.dimensions ?? null),
      ...((same || shape) && { scaled: same || shape!.scaled }),
    };
  });
  const updated: CatalogItem = {
    ...current,
    ...size,
    partialDimensions: null,
    model,
    modelSource: "generated",
    variants,
  };
  await db.catalog.put(updated);
  await queueModels(updated);
  log(`grok: ${item.id} done, ${JSON.stringify(size)} (${work})`);
  return updated;
}

// Writes one look's fields in place, so looks whose builds finish together don't overwrite each other, and only while
// the item still has the model the look was adapted from.
async function patchLook(
  id: string,
  look: ItemVariant,
  base: string | null,
  patch: Partial<ItemVariant>,
) {
  const current = await db.catalog.read(id);
  const index = current.variants.findIndex((v) => v.id === look.id);
  if (index === -1) throw new Error(`${id} no longer lists the look ${look.id}`);
  const [rows] = await db.sql([
    statement(
      `UPDATE catalog_items SET variants = json_set(variants, '$[${index}]', json(?2))
			WHERE id = ?1 AND json_extract(variants, '$[${index}].id') = ?3 AND model IS ?4 RETURNING id`,
      id,
      JSON.stringify({ ...current.variants[index], ...patch }),
      look.id,
      base,
    ),
  ]);
  if (!rows!.length) throw new Error(`${id}'s model or looks changed while ${look.id} was built`);
}

// The look's own photo, from its page where the store shows it only there, with the price that page shows.
async function captureLook(item: CatalogItem, look: ItemVariant, log: (line: string) => void) {
  log(`grok: capturing the page of ${item.id}'s look ${look.id}`);
  const [page] = await fetchPages([look.url]);
  const photo = page!.images[0] ?? page!.mainImage ?? page!.ogImage;
  if (!photo) throw new Error(`${look.url} shows no photo of ${look.name}`);
  const price =
    page!.variations?.combos.find((c) => productKey(c.url) === productKey(look.url))?.price ??
    look.price;
  const patch = { image: await storeLookPhoto(item.id, photo), price };
  await patchLook(item.id, look, item.model, patch);
  return { ...look, ...patch };
}

const photoHash = async (url: string) =>
  assetPath(url).match(/\/looks\/([0-9a-f]+)\./)?.[1] ??
  new Bun.CryptoHasher("sha256")
    .update(await fetchAsset(assetPath(url)))
    .digest("hex")
    .slice(0, 16);

// A built look whose model this one can share: one of its group (another size of its finish that only scales it),
// drawn at this look's own dimensions, or one of the same size with the same photo, which the store sells under another
// name. The listing's own look counts, with the item's model.
async function twinOf(item: CatalogItem, look: ItemVariant) {
  const built = item.variants.flatMap((other) => {
    const own = other.id === item.variant;
    const model = own ? item.model : other.model;
    if (other.id === look.id || !model) return [];
    const dimensions = (own ? item.dimensions : other.dimensions) ?? null;
    return [{ other, model, dimensions, image: own ? item.image : other.image }];
  });
  const group = modelGroup(item, look);
  const scaled = group && built.find((b) => modelGroup(item, b.other) === group);
  if (scaled)
    return {
      model: scaled.model,
      dimensions: look.dimensions ?? scaled.dimensions,
      swatch: scaled.other.swatch,
      why: `is ${scaled.other.id} at another size`,
    };
  if (look.shape === undefined || !look.image) return null;
  const hash = await photoHash(look.image);
  for (const b of built)
    if (b.other.shape === look.shape && b.image && (await photoHash(b.image)) === hash)
      return {
        model: b.model,
        dimensions: b.dimensions,
        swatch: b.other.swatch,
        why: `has ${b.other.id}'s photo and size`,
      };
  return null;
}

async function lookPrompt(item: CatalogItem, look: ItemVariant, script: boolean, photo: string) {
  const listed = item.variants.find((v) => v.id === item.variant);
  return (await LOOK_PROMPT_FILE.text())
    .replace("{{name}}", item.name)
    .replace("{{category}}", item.category)
    .replace("{{summary}}", item.summary)
    .replace("{{label}}", item.variantLabel)
    .replace("{{listed}}", listed?.name ?? "the listing's own")
    .replace("{{listedSize}}", sizeLine(item.dimensions, item.dimensionsNote))
    .replace("{{look}}", look.name)
    .replace(
      "{{lookSize}}",
      look.dimensions ? sizeLine(look.dimensions) : "infer from the target configuration",
    )
    .replace("{{script}}", script ? "For structural changes you may adapt base.py." : "")
    .replace("{{guidance}}", guidance(item))
    .replace("{{photo}}", photo);
}

// `target` is `<item id>/<look id>`.
export async function generateLook(target: string, log: (line: string) => void = () => {}) {
  const [id, lookId] = target.split("/") as [string, string];
  const item = await db.catalog.read(id);
  let look = item.variants.find((v) => v.id === lookId);
  if (!look) throw new Error(`${id} lists no look ${lookId}`);
  if (!item.model) throw new Error(`${id} has no model of its own to adapt to ${lookId} yet`);
  if (!look.image) look = await captureLook(item, look, log);

  const twin = await twinOf(item, look);
  if (twin) {
    await patchLook(id, look, item.model, {
      model: twin.model,
      dimensions: twin.dimensions,
      swatch: twin.swatch,
    });
    log(`grok: ${target} ${twin.why}, so shares its model`);
    return;
  }

  const work = await mkdtemp(join(tmpdir(), `look-${id}-${lookId}-`));
  await Bun.write(join(work, "base.glb"), await fetchAsset(assetPath(item.model)));
  const script = item.modelSource === "generated" ? await assets.get(`${id}/model.py`) : null;
  if (script) await Bun.write(join(work, "base.py"), await script.text());
  const own = `look${extname(assetPath(look.image!))}`;
  await Bun.write(join(work, own), await fetchAsset(assetPath(look.image!)));
  const photos = [own, ...(await collectPhotos(id, work))];
  log(`grok: adapting ${id}'s model to ${look.name} in ${work}`);
  await runGrok(work, photos, await lookPrompt(item, look, !!script, own), "low", log);
  const built = await readBuilt(join(work, "dimensions.json"));
  const model = await uploadModel(
    `${id}/variants/${lookId}`,
    await Bun.file(join(work, "model.glb")).bytes(),
  );
  // A size of a series keeps the size the item's build read for it, so the series stays consistent.
  const dimensions = (look.scaled && look.dimensions) || built.dimensions;
  await patchLook(id, look, item.model, { model, dimensions, swatch: built.swatch });
  log(`grok: ${target} done, ${JSON.stringify(dimensions)} (${work})`);
  // The other sizes of this finish can share it now.
  await queueModels(await db.catalog.read(id));
}
