import { expect, test } from "bun:test";
import { listedSize } from "./item-dimensions";

test("a height-only listing keeps its height while the full size stays unknown", () => {
  expect(listedSize({ width: null, height: 69.4, depth: null })).toEqual({
    dimensions: null,
    partialDimensions: { height: 69.4 },
  });
});
