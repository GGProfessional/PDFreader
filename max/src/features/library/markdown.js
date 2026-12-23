/*
 * Markdown to page elements. The text can come from anywhere, so it only ever becomes text nodes and a fixed set of elements:
 * nothing in it is treated as HTML, and links work only for web, mail and places in a document.
 */
import { el } from "../../core/api.js";

const LINK = /^folio:([\w-]{1,200})#(\d{1,7})$/;
function link(target, children, onPlace) {
  const place = LINK.exec(target);
  if (place) return el("button", { type: "button", className: "library-place", title: `Go to page ${place[2]}`, onclick: () => onPlace?.(place[1], Number(place[2])) }, ...children);
  if (/^(https?:\/\/|mailto:)/i.test(target)) { try { return el("a", { href: new URL(target).href, target: "_blank", rel: "noopener noreferrer", title: target }, ...children); } catch { /* not an address */ } }
  return el("span", {}, ...children);
}
const INLINE = [
  [/`([^`]+)`/, (m) => el("code", { textContent: m[1] })],
  [/\[([^\]]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\)/, (m, on) => link(m[2], inline(m[1], on), on)],
  [/\*\*(?=\S)([\s\S]*?\S)\*\*/, (m, on) => el("strong", {}, ...inline(m[1], on))],
  [/(?<!\w)__(?=\S)([\s\S]*?\S)__(?!\w)/, (m, on) => el("strong", {}, ...inline(m[1], on))],
  [/~~(?=\S)([\s\S]*?\S)~~/, (m, on) => el("del", {}, ...inline(m[1], on))],
  [/==(?=\S)([\s\S]*?\S)==/, (m, on) => el("mark", {}, ...inline(m[1], on))],
  [/\*(?=[^\s*])([^*]*?[^\s*])\*/, (m, on) => el("em", {}, ...inline(m[1], on))],
  [/(?<!\w)_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/, (m, on) => el("em", {}, ...inline(m[1], on))],
  [/https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/, (m, on) => link(m[0], [m[0]], on)],
];
function inline(text, onPlace) {
  const out = [];
  while (text) {
    let first = null, make;
    for (const [pattern, build] of INLINE) { const match = pattern.exec(text); if (match && (!first || match.index < first.index)) { first = match; make = build; } }
    if (!first) { out.push(text); break; }
    if (first.index) out.push(text.slice(0, first.index));
    out.push(make(first, onPlace));
    text = text.slice(first.index + first[0].length);
  }
  return out;
}

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const indent = (space) => space.replaceAll("\t", "    ").length;
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"));
const isTableRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line ?? "") && line.includes("-");

/**
 * options.onPlace(docId, page): a link to a page was clicked. options.onCheck(line, on): a checkbox was ticked (line counts from 0).
 */
export function markdown(source, options = {}) {
  return blocks(source.replaceAll("\r\n", "\n").split("\n").map((text, n) => ({ text, n })), options, 0);
}
function blocks(lines, options, depth) {
  const out = [], { onPlace } = options;
  for (let i = 0; i < lines.length;) {
    const { text } = lines[i];
    let match;
    if (!text.trim()) { i++; continue; }
    if ((match = /^\s*(`{3,}|~{3,})/.exec(text))) {
      const code = [];
      for (i++; i < lines.length && !lines[i].text.trim().startsWith(match[1]); i++) code.push(lines[i].text);
      i++;
      out.push(el("pre", {}, el("code", { textContent: code.join("\n") })));
    } else if ((match = /^(#{1,6})\s+(.*?)\s*#*$/.exec(text))) {
      out.push(el(`h${Math.min(6, match[1].length + 1)}`, { className: `h${match[1].length}` }, ...inline(match[2], onPlace)));
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(text)) { out.push(el("hr")); i++; } else if (/^\s*>/.test(text) && depth < 8) {
      const inner = [];
      for (; i < lines.length && /^\s*>/.test(lines[i].text); i++) inner.push({ ...lines[i], text: lines[i].text.replace(/^\s*>\s?/, "") });
      out.push(el("blockquote", {}, ...blocks(inner, options, depth + 1)));
    } else if (ITEM.test(text)) {
      const [list, next] = listFrom(lines, i, options, 0);
      out.push(list);
      i = next;
    } else if (text.includes("|") && isTableRule(lines[i + 1]?.text)) {
      const head = cells(text), align = cells(lines[i + 1].text).map((rule) => (rule.endsWith(":") ? (rule.startsWith(":") ? "center" : "right") : ""));
      const row = (tag, line) => el("tr", {}, ...head.map((_, c) => el(tag, { style: { textAlign: align[c] ?? "" } }, ...inline(line[c] ?? "", onPlace))));
      const body = [];
      for (i += 2; i < lines.length && lines[i].text.includes("|") && lines[i].text.trim(); i++) body.push(row("td", cells(lines[i].text)));
      out.push(el("div", { className: "library-table" }, el("table", {}, el("thead", {}, row("th", head)), el("tbody", {}, ...body))));
    } else {
      const part = [];
      do { if (part.length) part.push(el("br")); part.push(...inline(lines[i].text.trim(), onPlace)); i++; }
      while (i < lines.length && lines[i].text.trim() && !/^(#{1,6}\s|\s*>|\s*(`{3,}|~{3,}))/.test(lines[i].text) && !ITEM.test(lines[i].text) && !(lines[i].text.includes("|") && isTableRule(lines[i + 1]?.text)));
      out.push(el("p", {}, ...part));
    }
  }
  return out;
}
function listFrom(lines, i, options, depth) {
  const first = ITEM.exec(lines[i].text), level = indent(first[1]), ordered = /\d/.test(first[2]);
  const list = el(ordered ? "ol" : "ul", ordered && parseInt(first[2], 10) !== 1 ? { start: parseInt(first[2], 10) } : {});
  while (i < lines.length) {
    const match = ITEM.exec(lines[i].text);
    if (!match) {
      if (lines[i].text.trim() && /^\s{2,}/.test(lines[i].text) && list.lastChild) { list.lastChild.append(" ", ...inline(lines[i].text.trim(), options.onPlace)); i++; continue; } // a long item that goes on
      if (!lines[i].text.trim() && ITEM.test(lines[i + 1]?.text ?? "")) { i++; continue; }
      break;
    }
    const at = indent(match[1]);
    if (at < level) break;
    if (at > level + 1 && list.lastChild && depth < 12) { const [inner, next] = listFrom(lines, i, options, depth + 1); list.lastChild.append(inner); i = next; continue; }
    if (/\d/.test(match[2]) !== ordered && at <= level) break;
    const { n } = lines[i], item = el("li"), content = inline(match[4], options.onPlace);
    if (match[3] !== undefined) {
      const on = match[3] !== " ";
      item.className = `library-task${on ? " done" : ""}`;
      item.append(el("label", {}, el("input", { type: "checkbox", checked: on, disabled: !options.onCheck, onchange: (e) => options.onCheck(n, e.target.checked) }), el("span", {}, ...content)));
    } else item.append(...content);
    list.append(item);
    i++;
  }
  return [list, i];
}
/** Ticks or clears the checkbox in one line of the source. */
export function setCheck(source, line, on) {
  const lines = source.split("\n");
  if (lines[line] !== undefined) lines[line] = lines[line].replace(/^((?:\s*>\s?)*\s*(?:[-*+]|\d+[.)])\s+\[)[ xX](\])/, `$1${on ? "x" : " "}$2`);
  return lines.join("\n");
}
