/* A random quote from the document, or a random page if it has no text. */
import { app, copyText, dialog, el } from "../../core/api.js";
import { sentences } from "./util.js";

export async function open() {
  const { doc, view } = app;
  const list = sentences(doc, { min: 50, max: 260 });
  if (!list.length) return view.goTo(1 + Math.floor(Math.random() * doc.pages));
  let now;
  const quote = el("blockquote", { className: "play-quote" }), from = el("small");
  const draw = () => { now = list[Math.floor(Math.random() * list.length)]; quote.textContent = now.text; from.textContent = `Page ${now.page} of ${doc.name}`; return undefined; };
  draw();
  const go = await dialog({ title: "Surprise", body: [quote, from], actions: [["Another", draw], ["Copy", () => { copyText(`“${now.text}” (${doc.baseName}, page ${now.page})`); }], ["Go to this page", true, { primary: true }]] });
  if (go) view.goTo(now.page);
}
