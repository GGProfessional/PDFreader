/* The PDFs that the person opened: random tokens instead of paths. */
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute } from "node:path";

/** Writes a file so that it is always either the old or the new version, never half of one. */
export function saveJson(file, value) {
  writeFileSync(`${file}.new`, JSON.stringify(value));
  renameSync(`${file}.new`, file);
}
const isPdf = (path) => { try { return isAbsolute(path) && /\.pdf$/i.test(path) && statSync(path).isFile(); } catch { return false; } };

export class FileTokens {
  constructor(file, makeToken, limit = 2000) {
    Object.assign(this, { file, makeToken, limit, paths: new Map(), changed: false });
    try {
      for (const [token, path] of JSON.parse(readFileSync(file, "utf8"))) if (/^[\w-]{36}$/.test(token) && typeof path === "string") this.paths.set(token, path);
    } catch { /* first start, or damaged: the library then asks for the files again */ }
  }
  /** The token of a PDF, always the same one for the same path. null if it is not an existing PDF. */
  add(path) {
    if (!isPdf(path)) return null;
    let token = null;
    for (const [known, other] of this.paths) if (other === path) { token = known; break; }
    token ??= this.makeToken();
    this.paths.delete(token); // the most recently used ones are at the end
    this.paths.set(token, path);
    while (this.paths.size > this.limit) this.paths.delete(this.paths.keys().next().value);
    this.changed = true;
    this.save();
    return token;
  }
  path(token) { return typeof token === "string" ? this.paths.get(token) ?? null : null; }
  remove(token) { if (this.paths.delete(token)) { this.changed = true; this.save(); } }
  save() {
    if (!this.changed) return;
    try { saveJson(this.file, [...this.paths]); this.changed = false; } catch (error) { console.error("The list of files could not be saved:", error); }
  }
}
