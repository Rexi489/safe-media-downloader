import { build, transform } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";

await mkdir("dist", { recursive: true });

const sharedConfig = {
  bundle: true,
  minify: false,
  keepNames: true,
  sourcemap: false,
  target: ["firefox115"],
  legalComments: "inline"
};

const inspectorSource = await readFile("src/content/inspector.ts", "utf8");
const inspectorTransformed = await transform(inspectorSource, {
  loader: "ts",
  target: "firefox115",
  minify: false
});

await Promise.all([
  build({
    ...sharedConfig,
    entryPoints: ["src/background/index.ts"],
    outfile: "dist/background.js",
    format: "esm"
  }),
  build({
    ...sharedConfig,
    entryPoints: ["src/popup/popup.ts"],
    outfile: "dist/popup.js",
    format: "esm"
  }),
  build({
    ...sharedConfig,
    entryPoints: ["src/options/options.ts"],
    outfile: "dist/options.js",
    format: "esm"
  }),
  writeFile("dist/inspector.js", inspectorTransformed.code, "utf8")
]);

console.log("Built unminified extension bundles into dist/");
