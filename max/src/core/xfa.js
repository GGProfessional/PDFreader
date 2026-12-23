/* Pages of interactive forms made with Adobe LiveCycle (XFA) have no drawing in the file. PDF.js builds them as page elements, which are turned into a picture here for thumbnails and printing. */
import { pdfjs } from "./pdfjs-global.js";
import { el } from "./dom.js";

let rules = null;
/** The style rules for these forms, without what only makes sense on screen. */
const styles = () => (rules ??= [...document.styleSheets].flatMap((sheet) => { try { return [...sheet.cssRules]; } catch { return []; } }).map((rule) => rule.cssText).filter((text) => /xfa/i.test(text) && !/^@|:focus|\.highlight/.test(text)).join("\n"));

export async function drawXfa(pdf, page, viewport, canvas) {
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  const xfaHtml = await page.getXfa();
  if (!xfaHtml) return;
  const div = el("div");
  pdfjs.XfaLayer.render({ viewport: viewport.clone({ dontFlip: true }), div, xfaHtml, annotationStorage: pdf.annotationStorage, linkService: null, intent: "print" });
  div.style.setProperty("--total-scale-factor", 1);
  const style = document.createElement("style");
  style.textContent = `${styles()}\n.xfaTextfield, .xfaSelect { background: none !important; }`;
  const box = el("div", {}, style, div);
  const markup = new XMLSerializer().serializeToString(box);
  // A picture of markup runs no scripts and loads nothing from elsewhere.
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`)}`;
  await image.decode();
  g.drawImage(image, 0, 0);
}
