import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const templatePath = path.join(__dirname, "src", "template.html");
const entryPath = path.join(__dirname, "src", "app.js");
const distDir = path.join(__dirname, "dist");
const outPath = path.join(distDir, "monitor.html");

const result = await build({
  entryPoints: [entryPath],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  write: false,
});

const bundledJs = result.outputFiles[0].text;
// Escape </script> inside bundled JS so HTML parser never terminates the script tag early
const safeJs = bundledJs.replace(/<\/script>/gi, "<\\/script>");

const template = readFileSync(templatePath, "utf8");
const placeholder = "<!-- APP_SCRIPT_PLACEHOLDER -->";
if (!template.includes(placeholder)) {
  throw new Error(`Placeholder ${placeholder} not found in ${templatePath}`);
}

const finalHtml = template.replace(placeholder, () => `<script>${safeJs}</script>`);
// Validate the inlined script parses cleanly with no JS syntax errors
new Function(safeJs);
mkdirSync(distDir, { recursive: true });
writeFileSync(outPath, finalHtml, "utf8");

console.log(
  `Built ${outPath} (${(Buffer.byteLength(finalHtml, "utf8") / 1024).toFixed(1)} KiB)`
);
