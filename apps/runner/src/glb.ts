// glTF binary: a 12-byte header (magic, version, total length), then chunks of (length, type, data). The first chunk is
// the JSON scene description.
const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;

export type Gltf = {
  nodes?: { name?: string }[];
  [key: string]: unknown;
};

export function readGlb(bytes: Uint8Array): Gltf {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC || view.getUint32(16, true) !== JSON_CHUNK)
    throw new Error("not a GLB file");
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true))));
}
