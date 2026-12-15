// Build only the visitor entrypoint. Do not copy the regular public directory or any lab environment.
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { copyFileSync, mkdirSync, renameSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";

const source = fileURLToPath(new URL(".", import.meta.url));
const folder = resolve(source, "../../artifacts/public-demo");
const outDir = resolve(folder, "site");
const files = [
  ...["network", "signs", "replay", "traffic"].map((file) => ["data/" + file + ".json", folder]),
  ...["buildings.json", "crossings.json", "terrain.bin", "terrain.json", "road-experiment.json", "road-studies.json"]
    .map((file) => ["taza/" + file, resolve(source, "public")]),
  ["favicon.svg", resolve(source, "public")],
  ["tabletop.mp4", folder],
];
for (const [name, parent] of files) {
  if (!existsSync(resolve(parent, name))) throw new Error("Prepare the public asset first: " + name);
}
await build({
  configFile: false, publicDir: false, envDir: false, root: source, plugins: [react()],
  build: {
    outDir, emptyOutDir: true, sourcemap: false,
    rolldownOptions: {input: resolve(source, "demo.html")},
  },
});
renameSync(resolve(outDir,"demo.html"), resolve(outDir,"index.html"));
for (const [name, parent] of files) {
  const destination = resolve(outDir, name);
  mkdirSync(dirname(destination), {recursive: true});
  copyFileSync(resolve(parent, name), destination);
}
