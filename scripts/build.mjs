// Builds dist/pdf-reader.html from src/ and the npm packages in node_modules.
// Usage: npm ci && npm run build
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(here, "node_modules/pdfjs-dist");
const fontDir = join(here, "node_modules/@fontsource-variable/hanken-grotesk");
// Browsers turn CRLF into LF before they check the script against its hash, so the hash needs LF too.
const text = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const names = (dir, test) => readdirSync(join(dist, dir)).filter((n) => test.test(n)).map((n) => [n, readFileSync(join(dist, dir, n))]);

function bundle(id, files) {
  const header = Buffer.from(JSON.stringify(files.map(([name, data]) => [name, data.length])));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(header.length);
  const packed = gzipSync(Buffer.concat([size, header, ...files.map(([, data]) => data)]), { level: 9 });
  return `<script type="application/octet-stream" id="${id}">${packed.toString("base64")}</script>`;
}

// Keep only the PDF.js viewer styles this reader uses; its stylesheet also covers editors and dialogs.
const keep = [".textLayer", ".textLayerImages", ".annotationLayer", ".canvasWrapper", ".pdfViewer", ".pdfViewer .page", ".pdfViewer .dummyPage",
  ".pdfViewer.noUserSelect", '[data-main-rotation="90"]', '[data-main-rotation="180"]', '[data-main-rotation="270"]'];
const viewerCss = [":root{--viewer-container-height:0;--page-margin:1px auto -8px;--page-border:9px solid transparent;-webkit-user-select:none;user-select:none}"];
for (const [, selector, rules] of text(join(dist, "legacy/web/pdf_viewer.css")).matchAll(/^([^\s@/}][^\n]*) \{\n([\s\S]*?\n)\}/gm)) {
  if (keep.includes(selector) && !rules.includes("url(images/")) viewerCss.push(`${selector} {\n${rules}}`);
}

const js = (name) => readFileSync(join(dist, "legacy/build", name));
const viewerJs = text(join(dist, "legacy/web/pdf_viewer.mjs")).replace(/\/\/# sourceMappingURL.*/, "");
const bundles = [
  bundle("bundle-core", [
    ...["pdf.min.mjs", "pdf.worker.min.mjs", "pdf.renderer.min.mjs"].map((n) => [n, js(n)]),
    ["pdf_viewer.mjs", Buffer.from(viewerJs)],
  ]),
  bundle("bundle-data", [
    ...names("cmaps", /\.bcmap$/), ...names("standard_fonts", /\.(pfb|ttf)$/), ...names("wasm", /^(jbig2|openjpeg)\.wasm$/),
    ...names("legacy/web/images", /^annotation-.*\.svg$/),
  ]),
];

const licences = [["PDF.js", join(dist, "LICENSE")], ["Hanken Grotesk", join(fontDir, "LICENSE")], ["Adobe CMap resources", join(dist, "cmaps/LICENSE")],
  ...["LICENSE_FOXIT", "LICENSE_LIBERATION"].map((n) => [n, join(dist, "standard_fonts", n)]),
  ...readdirSync(join(dist, "wasm")).filter((n) => /^LICENSE.*(JBIG2|OPENJPEG)/.test(n)).map((n) => [n, join(dist, "wasm", n)])];
bundles.push(`<script type="text/plain" id="third-party-licences">\n${licences.map(([n, p]) => `===== ${n} =====\n${text(p).replaceAll("</script", "<\\/script")}`).join("\n")}\n</script>`);

const font = readFileSync(join(fontDir, "files/hanken-grotesk-latin-wght-normal.woff2")).toString("base64");
const parts = {
  "/*{{FONT_CSS}}*/": `@font-face{font-family:"Hanken Grotesk";font-weight:100 900;font-display:swap;src:url(data:font/woff2;base64,${font}) format("woff2")}`,
  "/*{{PDFJS_CSS}}*/": viewerCss.join("\n"),
  "/*{{APP_CSS}}*/": text(join(here, "src/app.css")),
  "/*{{APP_JS}}*/": text(join(here, "src/app.js")),
  "<!--{{BUNDLES}}-->": bundles.join("\n"),
};
let html = text(join(here, "src/index.html"));
for (const [slot, value] of Object.entries(parts)) html = html.replace(slot, () => value);
// The security policy names the exact script that may run; any other inline script is refused.
const [, script] = /<script type="module">([\s\S]*?)<\/script>/.exec(html);
html = html.replace("{{SCRIPT_HASH}}", () => `'sha256-${createHash("sha256").update(script).digest("base64")}'`);
mkdirSync(join(here, "dist"), { recursive: true });
writeFileSync(join(here, "dist/pdf-reader.html"), html);
console.log(`dist/pdf-reader.html: ${(html.length / 1e6).toFixed(1)} MB`);
