/* "Copy with citation" */
import { runCommand, toast } from "../../core/api.js";
import { copyRich, styleNow } from "./common.js";
import { detailsOf } from "./data.js";
import { printedPage } from "./edit.js";
import { inText, plain } from "./styles.js";

export async function copyQuote({ text, doc, parts }) {
  const { item, checked } = await detailsOf(doc);
  const first = await printedPage(doc, parts[0].page, item), last = await printedPage(doc, parts.at(-1).page, item);
  const cited = inText(item, styleNow(), { page: first === last ? first : `${first}-${last}` });
  // Quotation marks inside the quote become single ones.
  const inside = text.replace(/[“"]([^“”"]*)[”"]/g, "‘$1’").replace(/[.,;]$/, "");
  await copyRich([`“${inside}” ${cited}.`]);
  toast(`Copied with ${plain(cited)}`, checked ? {} : { action: ["Check the details", () => runCommand("cite-this")] });
}
