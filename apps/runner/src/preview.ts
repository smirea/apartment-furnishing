import { statement } from "@repo/shared/db";
import type { CatalogItem } from "@repo/shared/items";
import { lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { tracked } from "./children";
import { db } from "./remote";
import { uploadModel } from "./usdz";

const source = join(import.meta.dir, "../dust");
const venv = join(homedir(), ".cache/apartment-dust/venv");
const python = join(venv, "bin/python");

async function run(cwd: string, cmd: string[], input: unknown, timeout: number, home: string) {
  const proc = Bun.spawn(cmd, {
    cwd,
    env: { HOME: home, PATH: process.env.PATH, TMPDIR: cwd },
    stdin: new Blob([JSON.stringify(input)]),
    stdout: "pipe",
    stderr: "pipe",
    timeout,
  });
  const [code, out, err] = await tracked(
    proc,
    Promise.all([proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text()]),
  );
  if (code !== 0) throw new Error(`preview exited ${code}: ${(err || out).slice(-600)}`);
  return out.trim();
}

// One local GPU. Keep preview work out of Grok's working directory and out of its queue.
let pending = Promise.resolve();
let count = 0;

export const previewIdle = () => count === 0;

// A queued listing may wait behind three long Grok sessions. Use the idle GPU in the meantime.
export const nextPreview = statement(
  `SELECT j.id, j.target FROM jobs j JOIN catalog_items i ON i.id = j.target
   WHERE j.kind = 'buildModel' AND j.state = 'queued' AND i.model IS NULL AND j.result IS NULL
   ORDER BY j.id LIMIT 1`,
);

export function previewModel(
  item: CatalogItem,
  photos: string[] | ((work: string) => Promise<string[]>),
  jobId: number,
  log: (line: string) => void,
) {
  count++;
  const task = pending.then(async () => {
    const job = await db.jobs.read(jobId);
    if (!job || !["queued", "running"].includes(job.state) || job.result !== null || item.model)
      return;
    const measurements = item.dimensions ?? item.partialDimensions;
    if (!measurements) throw new Error("no listed measurement to scale the preview");
    const start = performance.now();
    const work = await realpath(await mkdtemp("/tmp/apartment-preview-"));
    try {
      const executable = await realpath(python);
      const { name, category, summary, dimensions } = item;
      const choice = await run(
        work,
        [python, "-B", join(source, "generate.py")],
        {
          name,
          category,
          summary,
          dimensions,
          photos: typeof photos === "function" ? await photos(work) : photos,
        },
        120_000,
        homedir(),
      );
      // Sand3D programs come from untrusted product images. Run only in the restricted child.
      await run(
        work,
        [
          "/usr/bin/sandbox-exec",
          "-D",
          `PYTHON=${executable}`,
          "-D",
          `RUNTIME=${dirname(dirname(executable))}`,
          "-D",
          `VENV=${venv}`,
          "-D",
          `SOURCE=${await realpath(source)}`,
          "-D",
          `WORK=${work}`,
          "-f",
          join(source, "build.sb"),
          python,
          "-B",
          join(source, "build.py"),
        ],
        measurements,
        30_000,
        work,
      );
      const current = await db.catalog.read(item.id);
      if (current.model || current.importedAt !== item.importedAt) return;
      const path = join(work, "preview.glb");
      const stat = await lstat(path);
      if (!stat.isFile() || !stat.size || stat.size > 8_000_000)
        throw new Error("invalid preview file size");
      const url = await uploadModel(`${item.id}/preview`, await Bun.file(path).bytes());
      await db.sql([
        statement(
          "UPDATE jobs SET result = ?2 WHERE id = ?1 AND kind = 'buildModel' AND state IN ('queued','running') AND target = ?3",
          jobId,
          url + "&preview=1",
          item.id,
        ),
      ]);
      log(
        `dust: ${item.id} preview in ${Math.round((performance.now() - start) / 1000)}s, ${choice}`,
      );
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
  pending = task
    .catch(async (error) => {
      log(`dust: skipping ${item.id} preview: ${error}`);
      // An empty result records an unsuccessful attempt so the queue can move on.
      await db
        .sql([
          statement(
            "UPDATE jobs SET result = '' WHERE id = ?1 AND kind = 'buildModel' AND result IS NULL",
            jobId,
          ),
        ])
        .catch(console.error);
    })
    .finally(() => count--);
  return pending;
}
