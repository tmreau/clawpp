// Construit la page de démo (demo-dist/, ignoré par git) : la vraie page clawpp, SDK OpenClaw remplacé par des stubs.
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "..", "demo-dist");
mkdirSync(out, { recursive: true });
const stubs = join(here, "stubs.ts");
await build({
  entryPoints: [join(here, "demo.ts")],
  bundle: true,
  format: "esm",
  outfile: join(out, "demo.js"),
  logLevel: "warning",
  plugins: [{
    name: "openclaw-stubs",
    setup(b) {
      b.onResolve({ filter: /^openclaw\/plugin-sdk\// }, () => ({ path: stubs }));
    },
  }],
});
// Thème clair minimal : variables utilisées par la page.
const vars = "--text:#1d1915;--text-strong:#000;--muted:#6b7280;--border:#d8dbe0;--border-strong:#b8bec7;--card:#fff;--elevated:#fff;--surface:#f7f8fa;--accent:#3d7bfd;--ok:#2fbf71;--warn:#f0b429;--danger:#e5484d;--info:#5b8def";
writeFileSync(join(out, "index.html"), `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>clawpp demo</title>
<link rel="stylesheet" href="demo.css"><style>:root{${vars}}body{margin:0;background:#eef0f3;font-family:system-ui,sans-serif}</style></head>
<body><div id="app"></div><script type="module" src="demo.js"></script></body></html>`);
console.log(`demo: ${join(out, "index.html")}`);
