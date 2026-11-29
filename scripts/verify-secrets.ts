/**
 * CI, before the deploy: fails when the Worker lacks a secret it requires, so a deploy never ships a Worker that
 * cannot answer. Reads secret names only, with the Cloudflare credentials in its environment.
 */
import { spawnSync } from "node:child_process";

const REQUIRED = ["API_TOKEN"];

const result = spawnSync("bunx", ["wrangler", "secret", "list", "--format", "json"], {
  encoding: "utf8",
  cwd: new URL("../apps/server/", import.meta.url).pathname,
  stdio: ["ignore", "pipe", "inherit"],
});
if (result.status !== 0) process.exit(result.status ?? 1);
// Wrangler can print a banner before its JSON.
const listed = JSON.parse(result.stdout.slice(result.stdout.indexOf("["))) as { name: string }[];
const onWorker = new Set(listed.map((secret) => secret.name));
const missing = REQUIRED.filter((name) => !onWorker.has(name));
if (missing.length) {
  console.error(
    `The Worker lacks ${missing.join(", ")}. Set them in env-manager prod, then run bun run secrets:push.`,
  );
  process.exit(1);
}
console.log(`The Worker has every required secret: ${REQUIRED.join(", ")}`);
