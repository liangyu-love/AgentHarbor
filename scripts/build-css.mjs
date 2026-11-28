import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

// The app's CSS is split: one entry stylesheet linked from dist/index.html plus one
// per lazy page. Fixtures render pages directly, so they need all of it, in the
// order the app would apply it (entry first, page sheets after).
export async function readBuiltCss(root) {
  const dist = path.join(root, "dist");
  let names;
  try { names = (await readdir(path.join(dist, "assets"))).filter(name => name.endsWith(".css")); } catch { names = []; }
  if (!names.length) throw new Error("Build CSS is missing. Run pnpm build first.");
  let entry = null;
  try {
    const html = await readFile(path.join(dist, "index.html"), "utf8");
    entry = html.match(/href="[^"]*\/assets\/([^"/]+\.css)"/)?.[1] ?? null;
  } catch { /* no index.html: fall back to name order */ }
  if (entry && !names.includes(entry)) entry = null;
  const ordered = [...(entry ? [entry] : []), ...names.filter(name => name !== entry).sort()];
  const parts = await Promise.all(ordered.map(name => readFile(path.join(dist, "assets", name), "utf8")));
  return parts.join("\n");
}
