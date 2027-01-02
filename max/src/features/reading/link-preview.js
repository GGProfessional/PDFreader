/* A small picture of the place a link goes to. */
import { $, clamp, el, on, pdfjs, renderPage } from "../../core/api.js";

const box = el("div", { className: "rd-preview", hidden: true, role: "tooltip" });
document.body.append(box);
let over = null, timer = 0;
const cache = new WeakMap(); // doc -> Map of place -> node

async function place(doc, dest) {
  const target = typeof dest === "string" ? await doc.pdf.getDestination(dest) : dest;
  if (!Array.isArray(target)) return null;
  const page = typeof target[0] === "object" && target[0] ? (await doc.pdf.getPageIndex(target[0])) + 1 : Number(target[0]) + 1;
  if (!(page >= 1 && page <= doc.pages)) return null;
  const kind = target[1]?.name;
  return { page, y: kind === "XYZ" ? target[3] : /^FitB?H$/.test(kind) ? target[2] : kind === "FitR" ? target[5] : null };
}
async function picture(doc, { page, y }) {
  const paper = await doc.pdf.getPage(page), width = 400, ratio = Math.min(devicePixelRatio || 1, 2);
  const viewport = paper.getViewport({ scale: width / paper.getViewport({ scale: 1 }).width });
  const whole = await renderPage(doc, page, { width: width * ratio });
  const height = Math.min(230, viewport.height);
  const top = typeof y === "number" ? clamp(viewport.convertToViewportPoint(0, y)[1] - 24, 0, viewport.height - height) : 0;
  const part = el("canvas", { width: width * ratio, height: height * ratio, style: { width: `${width}px`, height: `${height}px` } });
  part.getContext("2d").drawImage(whole, 0, -top * ratio);
  return el("div", {}, part, el("small", { textContent: `Page ${page}` }));
}
async function contents(link) {
  const section = link.closest("section"), view = link.closest(".view-box")?.view;
  if (!view) return null;
  const { doc } = view, page = Number(link.closest(".page").dataset.pageNumber);
  if (!cache.has(doc)) cache.set(doc, new Map());
  const known = cache.get(doc), key = `${page} ${section?.dataset.annotationId ?? link.href}`;
  if (known.has(key)) return known.get(key);
  const annotation = (await (await doc.pdf.getPage(page)).getAnnotations()).find((item) => item.id === section?.dataset.annotationId);
  let node = null;
  const address = annotation?.url ?? (/^(https?|mailto):/.test(link.href) && !link.href.startsWith(location.origin) ? link.href : null);
  if (address) node = el("div", {}, el("small", { textContent: "This link opens in your browser:" }), el("p", { textContent: address.length > 300 ? `${address.slice(0, 300)}…` : address }));
  else if (annotation?.dest) { const target = await place(doc, annotation.dest); if (target) node = await picture(doc, target); }
  known.set(key, node);
  return node;
}
function hide() { over = null; clearTimeout(timer); box.hidden = true; }
/** Called when the pointer comes to a link. */
export function hover(link) {
  if (over === link) return;
  hide();
  over = link;
  link.removeAttribute("title");
  link.addEventListener("pointerleave", hide, { once: true });
  link.addEventListener("click", hide, { once: true });
  timer = setTimeout(async () => {
    const node = await contents(link).catch((error) => { if (!(error instanceof pdfjs.RenderingCancelledException)) console.warn("No preview for this link:", error); return null; });
    if (!node || over !== link || !link.isConnected) return;
    box.replaceChildren(node);
    box.hidden = false;
    const at = link.getBoundingClientRect(), stage = $("stage").getBoundingClientRect();
    const above = at.top - box.offsetHeight - 8;
    box.style.top = `${at.bottom + 8 + box.offsetHeight < stage.bottom ? at.bottom + 8 : Math.max(stage.top + 4, above)}px`;
    box.style.left = `${clamp(at.left, stage.left + 6, Math.max(stage.left + 6, stage.right - box.offsetWidth - 6))}px`;
  }, 280);
}
$("views").addEventListener("scroll", hide, { capture: true, passive: true });
for (const name of ["tab-change", "tabs-change", "scale-change", "rotation-change", "command"]) on(name, hide);
addEventListener("blur", hide);
