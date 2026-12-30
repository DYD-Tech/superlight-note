import { build } from "esbuild";
import { fileURLToPath } from "node:url";

await build({
  entryPoints: [fileURLToPath(new URL("../../web/src/note-session-core.ts", import.meta.url))],
  outfile: fileURLToPath(new URL("./tmp/note-session/note-session.min.js", import.meta.url)),
  bundle: true,
  minify: true,
  format: "iife",
  globalName: "SuperlightNoteSession",
  target: ["es2020"],
  legalComments: "none",
});

await build({
  entryPoints: [fileURLToPath(new URL("../../web/src/note-long-press.ts", import.meta.url))],
  outfile: fileURLToPath(new URL("./tmp/note-session/note-gestures.min.js", import.meta.url)),
  bundle: true,
  minify: true,
  format: "iife",
  globalName: "SuperlightNoteGestures",
  target: ["es2020"],
  legalComments: "none",
});
