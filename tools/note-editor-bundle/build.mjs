import * as esbuild from "esbuild";
import { mkdirSync, writeFileSync, readFileSync } from "fs";
import { createHash } from "crypto";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, "tmp", "note-editor");
mkdirSync(outDir, { recursive: true });

const outfile = join(outDir, "note-editor.min.js");
await esbuild.build({
  entryPoints: [join(__dirname, "src", "index.js")],
  bundle: true,
  minify: true,
  format: "iife",
  globalName: "SuperlightNote",
  outfile,
  target: ["es2020"],
  legalComments: "none",
});

const jsBytes = readFileSync(outfile);
const hash = createHash("sha256").update(jsBytes).digest("hex").slice(0, 12);
const stamp = `cm6+markdown-it@${hash}`;
writeFileSync(join(outDir, "VERSION"), stamp + "\n", "utf8");

const pkg = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8"));
const readme = `# Vendored note editor (CodeMirror 6 + markdown-it)

Built by \`superlight-note/tools/note-editor-bundle\` (\`npm install && npm run build\`).
Do not edit \`note-editor.min.js\` by hand.

| File | Role |
|------|------|
| \`note-editor.min.js\` | IIFE → \`window.SuperlightNote\` |
| \`VERSION\` | Provenance stamp: sha256 of \`note-editor.min.js\` (first 12 hex) |

Pinned deps (see package.json): @codemirror/view ${pkg.dependencies["@codemirror/view"]}, markdown-it ${pkg.dependencies["markdown-it"]}.
`;
writeFileSync(join(outDir, "README.md"), readme, "utf8");
console.log("Wrote", outDir, stamp);