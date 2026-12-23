// Builds dist/ from src/ and the npm packages.
// Usage: node scripts/build.mjs [--out <folder>] [--only feature,feature]   (--only is for working on one feature)
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const option = (name) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : null; };
const out = resolve(option("--out") ?? join(root, "dist"));
const only = option("--only")?.split(",").filter(Boolean);
const modules = join(root, "node_modules");

const features = readdirSync(join(root, "src/features")).filter((name) => existsSync(join(root, "src/features", name, "index.js")) && (!only || only.includes(name))).sort();
const slash = (path) => path.replaceAll("\\", "/");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Every folder in src/features is one feature module; this list is generated so that features never touch each other's files.
const featureList = {
  name: "feature-list",
  setup(b) {
    b.onResolve({ filter: /^virtual:features$/ }, () => ({ path: "features", namespace: "features" }));
    b.onLoad({ filter: /.*/, namespace: "features" }, () => ({
      resolveDir: root,
      contents: `${features.map((name, i) => `import f${i} from "${slash(join(root, "src/features", name, "index.js"))}";`).join("\n")}
export default [${features.map((name, i) => `["${name}", f${i}]`).join(", ")}];`,
    }));
  },
};

const result = await build({
  entryPoints: { main: join(root, "src/main.js"), warm: join(root, "src/core/warm.js"), "index-worker": join(root, "src/core/index-worker.js") },
  outdir: out, bundle: true, splitting: true, format: "esm", minify: true, target: "chrome140", metafile: true, charset: "utf8",
  chunkNames: "chunks/[name]-[hash]", assetNames: "assets/[name]", legalComments: "none", logLevel: "warning",
  loader: { ".woff2": "file", ".svg": "dataurl", ".gif": "dataurl", ".png": "dataurl" }, plugins: [featureList], external: ["node:*", "fs", "path", "crypto"],
});

const text = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
// The scripts of the start-up are named in the page, so that they load at the same time and not one after the other.
const outputs = Object.fromEntries(Object.entries(result.metafile.outputs).map(([name, value]) => [slash(resolve(name)).slice(slash(out).length), value]));
const early = new Set();
(function follow(name) { for (const { path, kind } of outputs[name].imports) { const next = slash(resolve(path)).slice(slash(out).length); if (kind === "import-statement" && !early.has(next)) { early.add(next); follow(next); } } })("/main.js");
writeFileSync(join(out, "index.html"), text(join(root, "src/index.html")).replace("</head>", () => `${[...early].map((name) => `<link rel="modulepreload" href="${name}">\n`).join("")}</head>`));

const pdfjs = join(modules, "pdfjs-dist");
mkdirSync(join(out, "pdfjs"));
cpSync(join(pdfjs, "build/pdf.renderer.min.mjs"), join(out, "pdfjs/pdf.renderer.min.mjs"));
/*
 * One change to the parser of PDF.js: to find a page, it walks the page tree and reads every page before it, and it always looks for
 * the last page when a file opens. In a long file with a flat page tree (as many entries as pages) the entry can be read directly.
 * If anything about the tree is unusual, flatPage gives null and the normal way is taken.
 */
const FLAT_PAGE = `async flatPage(i){try{const top=this.toplevelPagesDict,kids=top.getRaw("Kids"),count=top.getRaw("Count");if(!Array.isArray(kids)||kids.length!==count||!(kids[i]instanceof Ref))return null;const nodes=await Promise.all([kids[i],kids[0],kids[count-1]].map(ref=>this.xref.fetchAsync(ref)));if(!nodes.every(node=>node instanceof Dict&&isName(node.getRaw("Type"),"Page")))return null;this.pageKidsCountCache.has(kids[i])||this.pageKidsCountCache.put(kids[i],1);this.pageIndexCache.has(kids[i])||this.pageIndexCache.put(kids[i],i);return[nodes[0],kids[i]]}catch{return null}}`;
const parser = readFileSync(join(pdfjs, "build/pdf.worker.min.mjs"), "utf8"), walk = "async getPageDict(e){";
if (parser.split(walk).length !== 2 || !["toplevelPagesDict", "pageKidsCountCache", "pageIndexCache"].every((name) => parser.includes(`this.${name}`))) throw new Error("PDF.js has changed: look at FLAT_PAGE in scripts/build.mjs.");
writeFileSync(join(out, "pdfjs/pdf.worker.min.mjs"), parser.replace(walk, () => `/* Changed for Folio Max: flatPage */${FLAT_PAGE}${walk}const flat=await this.flatPage(e);if(flat)return flat;`));
for (const name of ["cmaps", "standard_fonts", "iccs"]) cpSync(join(pdfjs, name), join(out, "pdfjs", name), { recursive: true });
mkdirSync(join(out, "pdfjs/wasm"));
for (const name of ["jbig2.wasm", "openjpeg.wasm", "qcms_bg.wasm"]) cpSync(join(pdfjs, "wasm", name), join(out, "pdfjs/wasm", name));
cpSync(join(pdfjs, "web/images"), join(out, "pdfjs/images"), { recursive: true });

// Features can bring their own files: src/features/<name>/assets.mjs exports [[path below node_modules, path below dist], ...]
for (const name of features) {
  const list = join(root, "src/features", name, "assets.mjs");
  if (!existsSync(list)) continue;
  for (const [from, to] of (await import(`file://${slash(list).startsWith("/") ? "" : "/"}${slash(list)}`)).default) {
    mkdirSync(dirname(join(out, to)), { recursive: true });
    cpSync(join(modules, from), join(out, to));
  }
}

// The app serves exactly these files and nothing else.
const files = readdirSync(out, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  .map((f) => slash(join(f.parentPath, f.name)).slice(slash(out).length)).sort();
writeFileSync(join(out, "files.json"), JSON.stringify(files));
const size = (prefix) => (Object.entries(result.metafile.outputs).filter(([k]) => k.endsWith(prefix)).reduce((n, [, v]) => n + v.bytes, 0) / 1e3).toFixed(0);
console.log(`${out}: ${features.length} features, start-up script ${size("/main.js")} KB, ${files.length} files`);
