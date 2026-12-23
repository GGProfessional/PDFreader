/*
 * Names of people and organisations. A name is { family, given, suffix } or { literal } (an organisation).
 * A particle belongs to the family name: { family: "van der Berg", given: "Anna" }.
 */
const PARTICLES = new Set("van von der den de la le les lo du di da dos das do del della dello delle degli ten ter te zu zum zur af av al el bin ibn ben abu st. san 't".split(" "));
const SUFFIX = /^(?:jr|sr|ii|iii|iv|v)\.?$/i;
const TITLES = /^(?:dr|prof|professor|mrs?|sir|dipl|phd|ph\.d|m\.d|msc|m\.sc|bsc|dphil|frcp)\.?,?$/i;
export const ORGANISATION = /\b(?:university|universit\p{L}*|institut\p{L}*|department|college|school|faculty|centre|center|laborator\p{L}*|labs?|organi[sz]ation|association|society|committee|commission|council|ministry|agency|bureau|office|foundation|company|corporation|corp|inc|ltd|llc|gmbh|group|team|consortium|collaboration|initiative|federation|union|bank|press|government|service|authority|academy|hospital|museum|library|network|programme|program|project|nations|trust|board|alliance|research)\b/iu;
const upper = /^\p{Lu}/u;
export const tidy = (text) => String(text ?? "").replace(/[\u0000-\u001f\u00a0\uE000-\uE00F]+/g, " ").replace(/\s+/g, " ").trim();
const suffixOf = (word) => (/^jr/i.test(word) ? "Jr." : /^sr/i.test(word) ? "Sr." : word.toUpperCase().replace(".", ""));
const isInitials = (word) => /^(?:\p{Lu}\.?-?){1,4}$/u.test(word);

export function parseName(text) {
  const name = tidy(text);
  if (!name) return null;
  if (/^\{.*\}$/.test(name)) return { literal: name.slice(1, -1).trim() };
  if (/^[^,]+,$/.test(name)) return { family: name.slice(0, -1).trim(), given: "" };
  const parts = name.split(",").map((part) => part.trim()).filter(Boolean);
  let suffix = "";
  if (parts.length > 1) {
    if (parts.length === 2 && SUFFIX.test(parts[1])) return { ...parseName(parts[0]), suffix: suffixOf(parts[1]) };
    const at = parts.findIndex((part, i) => i > 0 && SUFFIX.test(part));
    if (at > 0) suffix = suffixOf(parts.splice(at, 1)[0]);
    const given = parts.slice(1).join(" ").split(" ");
    let family = parts[0];
    if (given.length > 1 && SUFFIX.test(given.at(-1)) && !/^v$/i.test(given.at(-1))) suffix = suffixOf(given.pop());
    let from = given.length; // "Beethoven, Ludwig van"
    while (from > 1 && PARTICLES.has(given[from - 1])) from--;
    if (from < given.length) family = `${given.splice(from).join(" ")} ${family}`;
    return { family, given: given.join(" "), ...(suffix && { suffix }) };
  }
  if (isOrganisation(name)) return { literal: name };
  const words = name.split(" ").filter((word) => !TITLES.test(word));
  if (words.length > 2 && SUFFIX.test(words.at(-1)) && !/^v$/i.test(words.at(-1))) suffix = suffixOf(words.pop());
  if (words.length < 2) return { literal: words.join(" ") || name };
  const last = words.at(-1);
  if (/^\p{Lu}{1,3}$/u.test(last) && /\p{Ll}/u.test(name) && !words.slice(0, -1).some(isInitials)) return { family: words.slice(0, -1).join(" "), given: last, ...(suffix && { suffix }) }; // "Smith JA"
  let start = words.findIndex((word, i) => i > 0 && i < words.length - 1 && (PARTICLES.has(word) || (PARTICLES.has(word.toLowerCase()) && /^\p{Lu}\p{Ll}/u.test(word) && !/^(?:do|ben|te|lo|san)$/i.test(word))));
  const joined = words.findIndex((word, i) => i > 1 && i < words.length - 1 && word === "y"); // "José Ortega y Gasset"
  if (joined > 0 && (start < 0 || start > joined)) start = joined - 1;
  if (start < 0) start = words.length - 1;
  return { family: words.slice(start).join(" "), given: words.slice(0, start).join(" "), ...(suffix && { suffix }) };
}
export function isOrganisation(name) {
  const words = name.split(" ");
  return words.length === 1 || words.length > 6 || ORGANISATION.test(name) || /(?:^|\s)(?:of|for|and|the|&)\s/i.test(name) || /\d/.test(name);
}
/** Splits a line with several names: "A. Smith, B. Jones and C. Doe", "Smith, A.; Jones, B.", "Smith JA, Jones B". */
export function parseNames(text) {
  const line = tidy(text).replace(/[,;]?\s*\bet al\b\.?/i, "");
  if (!line) return [];
  if (/^\{[^{}]*\}$/.test(line)) return [parseName(line)];
  if (line.includes(";")) return line.split(";").map(parseName).filter(Boolean);
  if (ORGANISATION.test(line) && !line.includes(",")) return [{ literal: line }];
  const pieces = line.split(/\s*(?:,\s*)?(?:\band\b|&|\bund\b|\bet\b)\s+/i).filter(Boolean);
  const commas = pieces.flatMap((piece) => piece.split(",").map((part) => part.trim()).filter(Boolean));
  const single = (part) => part.split(" ").length === 1 || PARTICLES.has(part.split(" ")[0]);
  const initialsOnly = (part) => part.split(" ").every(isInitials);
  if (commas.length === pieces.length) return pieces.map(parseName).filter(Boolean);
  if (pieces.every((piece) => piece.split(",").length === 2 && single(piece.split(",")[0].trim()))) return pieces.map(parseName); // "Smith, Ann and Jones, Bob"
  const people = commas.filter((part) => !SUFFIX.test(part));
  if (people.length % 2 === 0 && people.every((part, i) => (i % 2 ? initialsOnly(part) || people.every((p, k) => k % 2 || single(p)) : !initialsOnly(part))) && people.some((part, i) => i % 2 === 0 && single(part))) { // "Smith, A., Jones, B."
    const names = [];
    for (const part of commas) { if (SUFFIX.test(part) && names.length) names.at(-1).push(part); else if (!names.length || names.at(-1).length >= 2) names.push([part]); else names.at(-1).push(part); }
    return names.map((name) => parseName(name.join(", ")));
  }
  const names = [];
  for (const part of commas) { if (SUFFIX.test(part) && names.length) names[names.length - 1] += `, ${part}`; else names.push(part); }
  return names.map(parseName).filter(Boolean);
}
/** As it is written in the form, one on each line; parseName reads it back. */
export function nameLine(name) {
  if (name.literal !== undefined) { const back = parseName(name.literal); return back?.literal === name.literal ? name.literal : `{${name.literal}}`; }
  return [name.family, name.given, name.suffix].filter(Boolean).join(", ") + (name.given ? "" : ",");
}

/** "Jean-Paul Marie" -> "J.-P. M." options: { dot, space, hyphen, max } */
export function initials(given = "", { dot = ".", space = " ", hyphen = "-", max = Infinity } = {}) {
  const compact = !/\p{Ll}/u.test(given);
  const out = [];
  for (const word of given.split(/[\s.]+(?!-)/u).filter(Boolean)) {
    const pieces = word.split(/[-‐‑–]/).map((piece) => piece.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")).filter(Boolean);
    if (!pieces.length || (!upper.test(pieces[0]) && /\p{Lu}/u.test(given))) continue; // small words between names
    if (pieces.length === 1 && compact && pieces[0].length <= 3) for (const letter of pieces[0]) out.push(letter + dot);
    else if (hyphen) out.push(pieces.map((piece) => [...piece][0] + dot).join(hyphen));
    else for (const piece of pieces) out.push([...piece][0].toUpperCase() + dot);
  }
  return out.slice(0, max).join(space);
}
export const familyOf = (name) => name.literal ?? name.family;
