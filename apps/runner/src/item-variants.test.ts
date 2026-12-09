import { expect, test } from "bun:test";
import type { Variations } from "./catalog";
import { listedLooks, MAX_LOOKS } from "./item-variants";

const listing = (combos: [color: string, size: string][], current: string): Variations => ({
  dimensions: ["Color", "Size"],
  combos: combos.map(([color, size]) => ({
    url: `${color}-${size}`,
    values: [color, size],
    price: null,
  })),
  current,
  perLook: true,
});

test("every color and size is a look, the page's own first and then the ones closest to it", () => {
  const looks = listedLooks(
    listing(
      [
        ["Olive Green", "84"],
        ["Olive Green", "120"],
        ["Black", "84"],
        ["Black", "120"],
        ["Navy", "84"],
      ],
      "Olive Green-120",
    ),
    [0],
  )!;
  expect(looks.looks.map((l) => [l.id, l.combo.url, l.shape])).toEqual([
    ["olive-green-120", "Olive Green-120", "120"],
    ["black-120", "Black-120", "120"],
    ["olive-green-84", "Olive Green-84", "84"],
    ["black-84", "Black-84", "84"],
    ["navy-84", "Navy-84", "84"],
  ]);
  expect(looks.current.id).toBe("olive-green-120");
  expect(looks.label).toBe("Color / Size");
});

test("a listing that sells one combination sells one look", () => {
  expect(listedLooks(listing([["Olive", "84"]], "Olive-84"), [0])).toBeNull();
});

test("a listing with hundreds of combinations keeps the page's own and the closest ones", () => {
  const combos = Array.from(
    { length: 30 },
    (_, c) => Array.from({ length: 10 }, (_, s) => [`c${c}`, `s${s}`]) as [string, string][],
  ).flat();
  const looks = listedLooks(listing(combos, "c7-s3"), [0])!;
  expect(looks.looks).toHaveLength(MAX_LOOKS);
  expect(looks.current.combo.url).toBe("c7-s3");
  expect(looks.looks.filter((l) => l.combo.values[0] === "c7")).toHaveLength(10);
});

test("names that slug the same get their own ids", () => {
  const looks = listedLooks(
    listing(
      [
        ["Grey", "84"],
        ["Grey!", "84"],
      ],
      "Grey-84",
    ),
    [0],
  )!;
  expect(looks.looks.map((l) => l.id)).toEqual(["grey-84", "grey-84-2"]);
});
