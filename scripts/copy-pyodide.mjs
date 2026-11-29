/**
 * Self-hosts the Pyodide runtime (Visualizer, Module 07/08): copies the core files from the installed `pyodide`
 * package into `public/pyodide/v<version>/` so the Python worker loads same-origin code instead of a third-party
 * CDN without an integrity check. Runs before `dev` and `build` (npm pre-scripts). Fails when the version the
 * worker expects (`PYODIDE_VERSION` in public/trace/python-worker.js) differs from the installed package.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "node_modules", "pyodide");
const version = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version;
const worker = readFileSync(join(root, "public", "trace", "python-worker.js"), "utf8");
const expected = worker.match(/PYODIDE_VERSION\s*=\s*"([^"]+)"/)?.[1];
if (expected !== version) {
  console.error(`[copy-pyodide] python-worker.js expects Pyodide ${expected}, but node_modules has ${version}. Update PYODIDE_VERSION.`);
  process.exit(1);
}
const FILES = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const out = join(root, "public", "pyodide", `v${version}`);
mkdirSync(out, { recursive: true });
let copied = 0;
for (const f of FILES) {
  const src = join(pkgDir, f), dst = join(out, f);
  if (!existsSync(src)) { console.error(`[copy-pyodide] missing ${src}`); process.exit(1); }
  if (existsSync(dst) && statSync(dst).size === statSync(src).size) continue;
  copyFileSync(src, dst); copied++;
}
console.log(`[copy-pyodide] Pyodide ${version} → public/pyodide/v${version} (${copied} file(s) updated)`);
