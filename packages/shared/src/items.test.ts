import { expect, test } from "bun:test";
import { looksToBuild, placedModel, type ItemVariant } from "./items";

const look = (
  id: string,
  finish: string,
  shape: string,
  scaled: boolean,
  model: string | null = null,
): ItemVariant => ({
  id,
  name: id,
  url: id,
  price: null,
  image: null,
  swatch: null,
  model,
  values: [shape, finish],
  shape,
  finish,
  scaled,
});

test("one build per finish: sizes that only scale it wait for that build and share it", () => {
  const variants = [
    look("40-moon", "moon", "40", true),
    look("24-moon", "moon", "24", true),
    look("40-sea", "sea", "40", true),
    look("24-sea", "sea", "24", true),
    look("tall-sea", "sea", "tall", false),
  ];
  const ids = (looks: ItemVariant[]) => looks.map((l) => l.id);
  const item = { variant: "40-moon", variants };
  expect(ids(looksToBuild(item))).toEqual(["24-moon", "40-sea", "tall-sea"]);
  variants[2] = look("40-sea", "sea", "40", true, "sea.glb");
  expect(ids(looksToBuild(item))).toEqual(["24-moon", "24-sea", "tall-sea"]);
});

test("a size that only scales a built finish draws that model stretched to its own size before its share lands", () => {
  const big = {
    ...look("70-moon", "moon", "70", true),
    dimensions: { width: 70, height: 35, depth: 1.5 },
  };
  const item = {
    variant: "40-moon",
    variants: [look("40-moon", "moon", "40", true), big, look("70-sea", "sea", "70", true)],
    model: "moon.glb",
    dimensions: { width: 40, height: 20, depth: 1.5 },
  };
  expect(placedModel(item, "70-moon")).toEqual({
    model: "moon.glb",
    dimensions: big.dimensions,
    stretch: true,
  });
  expect(placedModel(item, "70-sea")).toEqual({
    model: "moon.glb",
    dimensions: item.dimensions,
    stretch: false,
  });
});
