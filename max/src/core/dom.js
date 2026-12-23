/* Small helpers for building the page. */
export const $ = (id) => document.getElementById(id);

/** Builds an element. Children are always added as text or nodes, never as markup. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (key === "style" && typeof value === "object") {
      for (const [name, v] of Object.entries(value)) name.startsWith("--") ? node.style.setProperty(name, v) : (node.style[name] = v);
    } else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key in node && !key.startsWith("aria") && key !== "role" && key !== "list" && key !== "form") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

const SVG = "http://www.w3.org/2000/svg";
/** Builds an SVG element from attributes. */
export function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

/* Icons are 24x24 stroke drawings: a list of path strings. A path that starts with "!" is filled instead of stroked. */
const icons = {
  home: ["M4 11 12 4.5 20 11v8.500h-5.500v-5h-5v5H4z"], sidebar: ["M3.500 5h17v14h-17zM9.500 5v14"], up: ["m6 14.500 6-6 6 6"], down: ["m6 9.500 6 6 6-6"], left: ["m14.500 6-6 6 6 6"], right: ["m9.500 6 6 6-6 6"],
  minus: ["M5.500 12h13"], plus: ["M5.500 12h13M12 5.500v13"], search: ["M4.500 10.500a6 6 0 1 0 12 0a6 6 0 1 0-12 0M15 15l5 5"], close: ["m6 6 12 12M18 6 6 18"],
  rotate: ["M19.500 12a7.500 7.500 0 1 1-2.300-5.400L19.500 9M19.500 4v5h-5"], mark: ["M6.500 4h11v16L12 15.500 6.500 20z"], theme: ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0", "!M12 4a8 8 0 0 1 0 16z"],
  more: ["!M4 12a1.600 1.600 0 1 0 3.200 0a1.600 1.600 0 1 0-3.200 0M10.400 12a1.600 1.600 0 1 0 3.200 0a1.600 1.600 0 1 0-3.200 0M16.800 12a1.600 1.600 0 1 0 3.200 0a1.600 1.600 0 1 0-3.200 0"],
  back: ["M19 12H5M11 6l-6 6 6 6"], forward: ["M5 12h14M13 6l6 6-6 6"], undo: ["M8.500 5 4.500 9l4 4M5 9h9a5 5 0 0 1 0 10h-3"], redo: ["m15.500 5 4 4-4 4M19 9h-9a5 5 0 0 0 0 10h3"],
  pen: ["m14.500 5 4.500 4.500-8 8H6.500V13zM4.500 21h15"], note: ["M5 4.500h14v10l-5 5H5zM14 19.500v-5h5M8.500 9h7M8.500 12.500h3.500"], copy: ["M8.500 8.500h11v11h-11zM15.500 5.500v-1h-11v11h1"],
  save: ["M12 4.500v10M8 11l4 4 4-4M5 19.500h14"], trash: ["M5 7h14M9.500 7V4.500h5V7M7 7l.800 12.500h8.400L17 7"], list: ["M9 6.500h11M9 12h11M9 17.500h11M4.500 6.500h.01M4.500 12h.01M4.500 17.500h.01"],
  open: ["M3.500 18.500v-12a1 1 0 0 1 1-1h5l2 2.500h7a1 1 0 0 1 1 1v2M3.500 18.500l2.600-7.300a1 1 0 0 1 1-.700h13.400a.700.700 0 0 1 .700 1l-2.500 6.900a1 1 0 0 1-1 .600H4.300z"],
  pages: ["M7.500 3.500h10v13h-10zM4.500 7v13.500h10"], print: ["M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z"], settings: ["M4 7h9M17 7h3M13 4.800v4.400M4 17h3M11 17h9M7 14.800v4.400M4 12h13M20 12h0M17 9.800v4.400"],
  split: ["M3.500 5h17v14h-17zM12 5v14"], fit: ["M4.500 9V4.500H9M15 4.500h4.500V9M19.500 15v4.500H15M9 19.500H4.500V15"], text: ["M5 6.500V5h14v1.500M12 5v14M9.500 19h5"], star: ["m12 4 2.500 5.200 5.700.700-4.200 3.900 1.100 5.700L12 16.700l-5.100 2.800L8 13.800 3.800 9.900l5.700-.700z"],
  clock: ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M12 7.500V12l3 2"], command: ["M9 9h6v6H9zM9 9V6.500A2.500 2.500 0 1 0 6.500 9zM15 9h2.500A2.500 2.500 0 1 0 15 6.500zM15 15v2.500a2.500 2.500 0 1 0 2.500-2.500zM9 15H6.500A2.500 2.500 0 1 0 9 17.500z"],
  check: ["m5 12.500 4.500 4.500L19 7.500"], bolt: ["M13 3.500 5.500 13.500H12L11 20.500 18.500 10.500H12z"], keyboard: ["M3 7h18v10H3zM6.500 10.500h.01M10 10.500h.01M14 10.500h.01M17.500 10.500h.01M8 14h8"],
};
/** Adds drawings: { name: ["path", ...] }, 24x24, stroke 1.5. */
export const addIcons = (more) => Object.assign(icons, more);
export function icon(name) {
  const node = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: "i" });
  for (const d of icons[name] ?? icons.star) node.append(d[0] === "!" ? svg("path", { d: d.slice(1), fill: "currentColor", stroke: "none" }) : svg("path", { d }));
  return node;
}
export const iconButton = (name, label, onclick, props = {}) => el("button", { className: "icon", title: label, "aria-label": label, onclick, ...props }, icon(name));

export function debounce(fn, ms) {
  let timer;
  const run = (...args) => { clearTimeout(timer); timer = setTimeout(fn, ms, ...args); };
  run.cancel = () => clearTimeout(timer);
  return run;
}
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export const plural = (n, word, many = `${word}s`) => `${n.toLocaleString("en")} ${n === 1 ? word : many}`;
export const formatSize = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
export const idle = () => new Promise((done) => requestIdleCallback(done, { timeout: 300 }));
export const nextFrame = () => new Promise(requestAnimationFrame);
