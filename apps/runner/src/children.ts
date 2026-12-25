// Grok and Codex sessions run for minutes as child processes, which outlive a runner that launchd or `bun --watch`
// stops. The next runner starts the job over, so a survivor would only burn tokens on a result nobody reads.
import type { Subprocess } from "bun";

const live = new Set<Subprocess>();

for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    for (const child of live) child.kill();
    process.exit(signal === "SIGTERM" ? 143 : 130);
  });

export async function tracked<T>(child: Subprocess, run: Promise<T>): Promise<T> {
  live.add(child);
  try {
    return await run;
  } finally {
    live.delete(child);
  }
}

// Runs a CLI with `prompt` on stdin until it exits.
export async function runCli(
  cmd: string[],
  prompt: string,
  { cwd, env }: { cwd?: string; env?: Record<string, string> } = {},
) {
  const proc = Bun.spawn(cmd, {
    cwd,
    stdin: new Blob([prompt]),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
  });
  const [out, err, code] = await tracked(
    proc,
    Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]),
  );
  return { out, err, code };
}
