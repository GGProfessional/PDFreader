/* Stamps, pictures and signatures. */
import { app, confirmBox, db, dialog, el, formBox, iconButton, pickFiles, toast, uid } from "../../core/api.js";
import { putDown } from "./editor.js";
import { COLORS, safeColor, safeImage, setLook } from "./model.js";
import { textWidth } from "./paint.js";

const STAMP_COLORS = { Approved: "#1d8a4b", Final: "#1d8a4b", Paid: "#1d8a4b", Reviewed: "#1f5fd6", Draft: "#c76a00", Confidential: "#e5383b" };
function putStamp(text, color) {
  const lines = text.split("\n"), size = 22;
  setLook("stamp", { color });
  putDown({ type: "stamp", w: Math.max(...lines.map((line) => textWidth(line, size, true))) + 24, h: lines.length * size * 1.15 + 16, parts: { text, color } });
}
export const stamp = (name) => putStamp(name.toUpperCase(), STAMP_COLORS[name] ?? COLORS[6]);
export const dateStamp = () => putStamp(`RECEIVED\n${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`, "#1f5fd6");
export async function ownStamp() {
  const made = await formBox({ title: "Your own stamp", submit: "Use it", fields: [{ name: "text", label: "Text", type: "textarea", rows: 2, hint: "Up to four lines." }, { name: "color", label: "Color", type: "color", value: "#e5383b" }], check: (v) => (v.text.trim() ? null : "Write the text of the stamp.") });
  if (made) putStamp(made.text.trim().split("\n").slice(0, 4).map((line) => line.slice(0, 60)).join("\n"), safeColor(made.color));
}

/** How light the paper is at every place of a photo. A shadow over the paper must not be taken for ink. */
function paperOf(p, width, height) {
  const size = Math.max(8, Math.ceil(Math.max(width, height) / 24)), columns = Math.ceil(width / size), rows = Math.ceil(height / size), cells = new Float32Array(columns * rows).fill(1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4, k = Math.floor(y / size) * columns + Math.floor(x / size), light = Math.min(p[i], p[i + 1], p[i + 2]); if (light > cells[k]) cells[k] = light; }
  // A thick line can fill a cell: its surroundings say what the paper is like there.
  const near = cells.map((_, k) => { const cx = k % columns, cy = Math.floor(k / columns); let best = 1; for (let y = Math.max(0, cy - 1); y <= Math.min(rows - 1, cy + 1); y++) for (let x = Math.max(0, cx - 1); x <= Math.min(columns - 1, cx + 1); x++) best = Math.max(best, cells[y * columns + x]); return Math.min(best, cells[k] * 1.25 > best ? cells[k] : best); });
  const at = (x, y) => near[Math.min(rows - 1, Math.max(0, y)) * columns + Math.min(columns - 1, Math.max(0, x))];
  return (px, py) => { const u = px / size - 0.5, v = py / size - 0.5, x = Math.floor(u), y = Math.floor(v), a = u - x, b = v - y; return (at(x, y) * (1 - a) + at(x + 1, y) * a) * (1 - b) + (at(x, y + 1) * (1 - a) + at(x + 1, y + 1) * a) * b; };
}
/** Reads a picture and draws it again, so that nothing but its pixels gets into the document. */
async function readImage(file, { limit = 1600, clear = false } = {}) {
  let picture;
  try { picture = await createImageBitmap(file); } catch { toast(`“${file.name}” is not a picture this app can read.`); return null; }
  const k = Math.min(1, limit / Math.max(picture.width, picture.height));
  const canvas = el("canvas", { width: Math.max(1, Math.round(picture.width * k)), height: Math.max(1, Math.round(picture.height * k)) }), g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(picture, 0, 0, canvas.width, canvas.height);
  if (clear) { // paper becomes see-through, ink stays
    const { width, height } = canvas, data = g.getImageData(0, 0, width, height), p = data.data, paper = paperOf(p, width, height);
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) { const part = Math.min(p[i], p[i + 1], p[i + 2]) / paper(x, y); p[i + 3] *= Math.min(1, Math.max(0, (0.84 - part) / 0.24)); }
    g.putImageData(data, 0, 0);
  }
  return canvas;
}
/** Cuts off the empty edges. Returns null if there is nothing on the canvas. */
function trim(canvas) {
  const { width, height } = canvas, { data } = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height);
  let l = width, t = height, r = -1, b = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 12) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; b = y; }
  if (r < 0) return null;
  const pad = 4, w = r - l + 1 + 2 * pad, h = b - t + 1 + 2 * pad, out = el("canvas", { width: w, height: h });
  out.getContext("2d").drawImage(canvas, pad - l, pad - t);
  return out;
}
const smallPhoto = (canvas) => { // photographs are much smaller as JPEG; pictures with see-through parts have to stay PNG
  const { data } = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return canvas.toDataURL("image/png");
  const [png, jpeg] = [canvas.toDataURL("image/png"), canvas.toDataURL("image/jpeg", 0.9)];
  return jpeg.length < png.length * 0.6 ? jpeg : png;
};
export async function picture(file) {
  file ??= (await pickFiles("image/png,image/jpeg,image/webp,image/gif,image/bmp"))[0];
  const canvas = file && await readImage(file);
  if (!canvas) return;
  const k = Math.min(1, 260 / Math.max(canvas.width, canvas.height) / 0.75) * 0.75;
  putDown({ type: "image", w: canvas.width * k, h: canvas.height * k, parts: { image: smallPhoto(canvas) } });
}

/* ---- Signatures */
const FONTS = [["Handwriting", "'Segoe Script', 'Bradley Hand', 'Snell Roundhand', cursive"], ["Ink", "'Ink Free', 'Segoe Print', 'Comic Sans MS', cursive"], ["Formal", "'Lucida Handwriting', 'Monotype Corsiva', 'Apple Chancery', cursive"], ["Book italic", "italic Georgia, 'Times New Roman', serif"]];
function putSignature({ image, w, h }) { const k = Math.min(170 / w, 70 / h); putDown({ type: "signature", w: w * k, h: h * k, parts: { image } }); }
export async function sign() {
  const kept = await db.get("markup", "signatures").catch(() => null), saved = (Array.isArray(kept) ? kept : []).filter((item) => safeImage(item?.image) && item.w > 0 && item.h > 0);
  const choice = saved.length ? await dialog({ title: "Sign", body: (close) => {
    const grid = el("div", { className: "markup-saved" });
    const draw = () => grid.replaceChildren(...saved.map((item) => el("div", {}, el("button", { type: "button", className: "pick", title: "Use this signature", "aria-label": "Use this signature", onclick: () => close(item) }, el("img", { src: item.image, alt: "Your signature" })),
      iconButton("trash", "Delete this signature", async () => { if (!(await confirmBox("Delete signature?", "It is removed from this list. Files you already signed stay as they are.", "Delete", true))) return; saved.splice(saved.indexOf(item), 1); await db.set("markup", "signatures", saved); draw(); }, { type: "button" }))));
    draw();
    return [grid, el("p", { className: "note", textContent: "Signatures are pictures, kept only on this computer. They do not prove who signed the way a digital certificate does." })];
  }, actions: [["Cancel"], ["New signature", "new", { primary: true }]] }) : "new";
  if (!choice) return;
  if (choice !== "new") return putSignature(choice);
  const made = await newSignature();
  if (!made) return;
  if (made.keep) { saved.unshift(made.item); await db.set("markup", "signatures", saved.slice(0, 12)); }
  if (app.tab) putSignature(made.item);
}
function newSignature() {
  let way = "draw", ink = "#14213d", photo = null, font = FONTS[0][1];
  const strokes = [];
  const pad = el("canvas", { className: "markup-pad", width: 1200, height: 520, "aria-label": "Draw your signature here", role: "img" });
  const paint = (canvas) => {
    const g = canvas.getContext("2d");
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.strokeStyle = g.fillStyle = ink;
    g.lineCap = g.lineJoin = "round";
    for (const stroke of strokes) for (let i = 0; i < stroke.length; i++) { const [x, y, w] = stroke[i], [px, py] = stroke[i - 1] ?? [x, y]; g.lineWidth = w; g.beginPath(); g.moveTo(px, py); g.lineTo(x + 0.01, y); g.stroke(); }
  };
  let drawing = null;
  const spot = (e) => { const box = pad.getBoundingClientRect(); return [((e.clientX - box.left) / box.width) * pad.width, ((e.clientY - box.top) / box.height) * pad.height]; };
  pad.onpointerdown = (e) => { e.preventDefault(); pad.setPointerCapture(e.pointerId); drawing = [[...spot(e), 7]]; strokes.push(drawing); paint(pad); };
  pad.onpointermove = (e) => {
    if (!drawing) return;
    for (const step of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) {
      const [x, y] = spot(step), last = drawing.at(-1), distance = Math.hypot(x - last[0], y - last[1]);
      if (distance < 3) continue;
      // Quick strokes are thinner, as with a real pen.
      const want = step.pointerType === "pen" ? 2 + step.pressure * 11 : Math.max(3.5, 9 - distance * 0.09);
      drawing.push([(x + last[0]) / 2, (y + last[1]) / 2, last[2] * 0.7 + want * 0.3], [x, y, last[2] * 0.5 + want * 0.5]);
    }
    paint(pad);
  };
  pad.onpointerup = pad.onpointercancel = () => { drawing = null; };
  const name = el("input", { type: "text", maxLength: 60, placeholder: "Your name", "aria-label": "Your name" }), typed = el("canvas", { className: "markup-typed", width: 1200, height: 260, role: "img", "aria-label": "Preview" });
  const type = (canvas) => {
    const g = canvas.getContext("2d"), italic = font.startsWith("italic "), family = font.replace("italic ", "");
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = ink; g.textAlign = "center"; g.textBaseline = "middle";
    const face = (size) => `${italic ? "italic " : ""}${size}px ${family}`;
    g.font = face(130);
    g.font = face(Math.min(130, (130 * 1120) / (g.measureText(name.value).width || 1)));
    g.fillText(name.value, canvas.width / 2, canvas.height / 2);
  };
  name.oninput = () => type(typed);
  const face = el("select", { "aria-label": "Style" }, ...FONTS.map(([label, value]) => el("option", { value, textContent: label })));
  face.onchange = () => { font = face.value; type(typed); };
  const shown = el("canvas", { className: "markup-typed", width: 600, height: 200, role: "img", "aria-label": "Preview" });
  const choose = el("button", { type: "button", className: "button", textContent: "Choose a picture of your signature", onclick: async () => {
    const [file] = await pickFiles("image/png,image/jpeg,image/webp");
    photo = file && (await readImage(file, { limit: 1200, clear: true }));
    if (photo) { photo = trim(photo); if (!photo) toast("No ink was found in this picture."); }
    if (photo) { shown.width = photo.width; shown.height = photo.height; shown.getContext("2d").drawImage(photo, 0, 0); }
  } });
  const parts = {
    draw: el("div", { className: "fields" }, pad, el("button", { type: "button", className: "button", textContent: "Start again", onclick: () => { strokes.length = 0; paint(pad); } })),
    type: el("div", { className: "fields", hidden: true }, el("div", { className: "row" }, name, face), typed),
    image: el("div", { className: "fields", hidden: true }, choose, shown, el("p", { className: "note", textContent: "Write on white paper and take a photo. The white becomes see-through." })),
  };
  const ways = el("div", { className: "seg" }, ...[["draw", "Draw"], ["type", "Type"], ["image", "Picture"]].map(([id, label]) => el("button", { type: "button", "aria-pressed": id === way, textContent: label, onclick: (e) => { way = id; for (const other of e.target.parentNode.children) other.setAttribute("aria-pressed", other === e.target); for (const [key, node] of Object.entries(parts)) node.hidden = key !== id; } })));
  const colors = el("div", { className: "seg" }, ...[["#14213d", "Blue-black"], ["#111111", "Black"], ["#1747b5", "Blue"]].map(([color, label]) => el("button", { type: "button", "aria-pressed": color === ink, textContent: label, onclick: (e) => { ink = color; for (const other of e.target.parentNode.children) other.setAttribute("aria-pressed", other === e.target); paint(pad); type(typed); } })));
  const keep = el("input", { type: "checkbox", checked: true }), error = el("p", { className: "error", role: "alert" });
  return dialog({ title: "New signature", wide: true, body: [el("div", { className: "row" }, ways, colors), ...Object.values(parts), el("label", { className: "markup-check" }, keep, "Keep it for the next time, on this computer"), error], actions: [["Cancel"], ["Use it", () => {
    const canvas = way === "draw" ? trim(pad) : way === "type" ? name.value.trim() && trim(typed) : photo;
    if (!canvas) { error.textContent = way === "draw" ? "Draw your signature first." : way === "type" ? "Type your name first." : "Choose a picture first."; return undefined; }
    return { keep: keep.checked, item: { id: uid(), image: canvas.toDataURL("image/png"), w: canvas.width, h: canvas.height } };
  }, { primary: true }]] });
}
