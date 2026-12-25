// 3D model builds run on Grok through the grok CLI, signed in with the Mac's own account. Everything else still goes
// through codex (./codex.ts).
import { runCli } from "./children";

if (!Bun.which("grok")) throw new Error("grok CLI not found on PATH");

// Pinned so the runner doesn't follow whatever model the Mac's own Grok config picks.
export const GROK_MODEL = "grok-4.7";

// One headless session in `work`. Grok has no flag to attach images: the prompt names the photos saved in `work`, and
// its file-read tool shows them. The workspace sandbox lets it write only `work` and the temp folders, so the shared uv
// cache must live under a temp folder.
export async function grok(
  work: string,
  prompt: string,
  { effort, env }: { effort: "low" | "medium" | "high"; env?: Record<string, string> },
) {
  const { out, err, code } = await runCli(
    [
      "grok",
      "-p",
      "-",
      "--cwd",
      work,
      "-m",
      `${GROK_MODEL}[context=256k,reasoning_effort=${effort},fast=true]`,
      "--sandbox",
      "workspace",
      "--always-approve",
      "--no-memory",
      "--no-plan",
      "--no-subagents",
      "--disable-web-search",
      "--no-auto-update",
      "--output-format",
      "json",
    ],
    prompt,
    { cwd: work, env },
  );
  let result: { is_error?: boolean; result?: string } | null = null;
  try {
    result = JSON.parse(out);
  } catch {}
  const ok = code === 0 && result !== null && !result.is_error;
  return { ok, code, message: result?.result ?? (err || out) };
}
