export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

// What to put before a product name that doesn't already start with its brand.
export const brandPrefix = (brand: string | null | undefined, name: string) =>
  brand && !name.toLowerCase().startsWith(brand.toLowerCase()) ? `${brand} ` : "";
