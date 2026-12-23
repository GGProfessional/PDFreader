/* The document as a book in 3D: every leaf is a grid that bends around the spine as it turns. */
import { app, clamp, el, iconButton, renderPage } from "../../core/api.js";
import { button, cameraMatrix, closeWhenLost, cross, ease, gameLayer, makeProgram, multiply, openGl, perspective, reduced, stillHere, unit, fullCanvas } from "./util.js";

const VERTEX = `
in vec2 grid; uniform mat4 view; uniform float turn, bend, skew, wide, lift, shift, side; uniform vec2 grow;
out vec2 uv; out vec3 normal; out float along, across;
void main() {
  float s = grid.x * wide, t = clamp(turn + skew * grid.y * sin(turn * 3.14159265), 0.0, 1.0);
  float k = bend * sin(t * 3.14159265) / wide, a = t * 3.14159265 - k * wide * 0.5, angle = a + k * s;
  vec2 at = abs(k) < 0.001 ? s * vec2(cos(a), sin(a)) : vec2(sin(angle) - sin(a), cos(a) - cos(angle)) / k;
  uv = vec2(grid.x, 0.5 - grid.y);
  normal = vec3(-sin(angle), 0.0, cos(angle));
  along = at.x; across = grid.y;
  gl_Position = view * vec4(at.x + shift + side * grow.x * grid.x, grid.y + grow.y, at.y + lift, 1.0);
}`;
const FRAGMENT = `
in vec2 uv; in vec3 normal; in float along, across; out vec4 color;
uniform sampler2D front, back; uniform float hasFront, hasBack, wide, plain; uniform vec4 shade; uniform vec3 paper;
void main() {
  if (plain > 1.5) { vec2 d = max(abs(vec2(uv.x * 2.0 - 1.0, across * 2.0)) - 0.72, 0.0) / 0.28; color = vec4(0.0, 0.0, 0.0, 0.42 * pow(clamp(1.0 - length(d), 0.0, 1.0), 1.6)); return; }
  bool face = gl_FrontFacing;
  vec2 at = face ? uv : vec2(1.0 - uv.x, uv.y);
  vec3 ink = paper;
  if (plain > 0.5) ink = paper * (0.80 + 0.12 * step(0.5, fract(plain * 7.3)));
  else if (face) ink = mix(paper, texture(front, at).rgb, hasFront);
  else ink = mix(paper, texture(back, at).rgb, hasBack);
  vec3 n = normalize(face ? normal : -normal);
  float light = 0.66 + 0.40 * max(0.0, dot(n, normalize(vec3(-0.28, 0.35, 0.9)))) + 0.10 * pow(max(0.0, dot(n, normalize(vec3(0.45, 0.1, 0.8)))), 18.0);
  float gutter = 1.0 - 0.34 * exp(-uv.x * wide * 24.0);
  float under = 1.0 - shade.y * smoothstep(shade.x + 0.16, shade.x - 0.08, abs(along)) - shade.w * smoothstep(shade.z + 0.16, shade.z - 0.08, abs(along));
  color = vec4(min(ink * light * gutter * max(under, 0.35), 1.0), 1.0);
}`;
const SEGMENTS = 44, ROWS = 10;

export async function open() {
  const { doc, view } = app;
  const first = (await doc.pdf.getPage(1)).getViewport({ scale: 1 });
  if (!stillHere(doc)) return;
  const wide = clamp(first.width / first.height, 0.4, 1.9), leaves = Math.ceil(doc.pages / 2);
  const label = el("span", { className: "play-count", "aria-live": "polite" });
  const slider = el("input", { type: "range", min: 0, max: leaves, "aria-label": "Place in the book" });
  const auto = button("Turn by itself", () => { playing = !playing && goal < leaves; auto.setAttribute("aria-pressed", playing); turnLater(1200); });
  const layer = gameLayer({ title: doc.baseName, className: "play-book", controls: [iconButton("left", "Back (←)", () => previous()), label, iconButton("right", "Next (→)", () => next()), slider, auto, button("Open this page", () => openHere())], help: "Click or drag a page to turn it, or use the arrow keys. Enter opens the page.", onKey(e) {
    const go = { ArrowRight: next, ArrowLeft: previous, PageDown: next, PageUp: previous, " ": next, Home: () => jump(0), End: () => jump(leaves), Enter: openHere }[e.key];
    if (!go || e.target.closest?.("button, input")) return;
    e.preventDefault();
    go();
  } });
  const canvas = fullCanvas(layer);
  const gl = openGl(canvas);
  if (!gl) return layer.close();
  closeWhenLost(layer, canvas);
  const { program, at } = makeProgram(gl, VERTEX, FRAGMENT);
  const points = [], order = [];
  for (let y = 0; y <= ROWS; y++) for (let x = 0; x <= SEGMENTS; x++) points.push(x / SEGMENTS, y / ROWS - 0.5);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < SEGMENTS; x++) { const i = y * (SEGMENTS + 1) + x; order.push(i, i + 1, i + SEGMENTS + 1, i + 1, i + SEGMENTS + 2, i + SEGMENTS + 1); }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(order), gl.STATIC_DRAW);
  gl.useProgram(program);
  const slot = gl.getAttribLocation(program, "grid");
  gl.enableVertexAttribArray(slot);
  gl.vertexAttribPointer(slot, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(at.back, 1);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const sharp = gl.getExtension("EXT_texture_filter_anisotropic");

  /* Pages become textures when they are about to be seen; the oldest are thrown away. */
  const textures = new Map(), loading = new Set();
  let wanted = [];
  const blank = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, blank);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  const load = async (n) => {
    loading.add(n);
    try {
      const picture = await renderPage(doc, n, { width: Math.round(Math.min(1100, canvas.h * canvas.k * wide * 0.95)) });
      if (layer.closed) return;
      const sheet = el("canvas", { width: 1024, height: Math.round(1024 / wide) }), pen = sheet.getContext("2d");
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, sheet.width, sheet.height);
      const k = Math.min(sheet.width / picture.width, sheet.height / picture.height);
      pen.drawImage(picture, (sheet.width - picture.width * k) / 2, (sheet.height - picture.height * k) / 2, picture.width * k, picture.height * k);
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
      if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      textures.set(n, texture);
      while (textures.size > 22) { const old = [...textures.keys()].find((key) => !wanted.includes(key)); if (old === undefined) break; if (textures.get(old) !== blank) gl.deleteTexture(textures.get(old)); textures.delete(old); }
    } catch (error) { if (!layer.closed && !doc.closed) console.warn(`Page ${n} could not be drawn:`, error); textures.set(n, blank); } finally { loading.delete(n); if (!layer.closed) { feed(); layer.wake(); } }
  };
  const feed = () => { for (const n of wanted) { if (loading.size >= 2) return; if (!textures.has(n) && !loading.has(n)) load(n); } };

  /* Leaf i carries page 2i+1 on its front and 2i+2 on its back. `goal` leaves lie on the left, or are on their way there. */
  let goal = Math.min(leaves, Math.floor(view.page / 2)), playing = false, timer = 0, shift = goal === 0 ? -wide / 2 : 0;
  const flying = new Map(); // leaf -> { t, from, to, time, held, skew }
  const send = (i, to) => { const leaf = flying.get(i) ?? { t: 1 - to, skew: 0, lead: -1 }; Object.assign(leaf, { from: leaf.t, to, time: 0, held: false }); flying.set(i, leaf); layer.wake(); };
  const turnLater = (ms = 4700) => { clearTimeout(timer); if (playing) timer = setTimeout(() => { if (!drag) { if (goal < leaves) next(); if (goal >= leaves) { playing = false; auto.setAttribute("aria-pressed", false); } } turnLater(); }, ms); };
  layer.stop(() => clearTimeout(timer));
  const show = () => { const right = goal * 2 + 1, left = goal * 2; const names = [left >= 1 && left, right <= doc.pages && right].filter(Boolean); label.textContent = `${names.length > 1 ? `Pages ${left} and ${right}` : `Page ${names[0] ?? doc.pages}`} of ${doc.pages}`; slider.value = goal; };
  const turned = () => { show(); import("./sound.js").then((m) => m.pageTurn(0.6, true)); };
  function next() { if (goal < leaves) { send(goal, 1); goal++; turned(); } }
  function previous() { if (goal > 0) { goal--; send(goal, 0); turned(); } }
  function jump(to) {
    to = clamp(to, 0, leaves);
    if (to === goal) return;
    const steps = Math.min(5, Math.abs(to - goal)), forward = to > goal;
    flying.clear();
    goal = forward ? to - steps : to + steps;
    for (let i = 0; i < steps; i++) { const leaf = forward ? goal++ : --goal; send(leaf, forward ? 1 : 0); flying.get(leaf).time = -i * 0.09; }
    turned();
  }
  slider.oninput = () => jump(Number(slider.value));
  const here = () => clamp(goal === 0 ? 1 : goal * 2, 1, doc.pages);
  function openHere() { const page = here(); layer.close(); view.goTo(page); }

  /* The camera looks down on the table at an angle. */
  const eye = [0, -0.62, 2.35], forward = unit([0, 0.62 - 0.02, -2.35]), right = unit(cross(forward, [0, 1, 0])), up = cross(right, forward);
  let fov = 0.6;
  const paperPoint = (e) => { // where a window position meets the table
    const box = canvas.getBoundingClientRect(), f = Math.tan(fov / 2), aspect = canvas.w / canvas.h;
    const x = ((e.clientX - box.left) / box.width) * 2 - 1, y = 1 - ((e.clientY - box.top) / box.height) * 2;
    const ray = [0, 1, 2].map((i) => forward[i] + right[i] * x * f * aspect + up[i] * y * f);
    const k = -eye[2] / ray[2];
    return [eye[0] + ray[0] * k - shift, eye[1] + ray[1] * k];
  };
  let drag = null;
  layer.listen(canvas, "pointerdown", (e) => {
    if (e.button !== 0) return;
    const [x, y] = paperPoint(e);
    if (Math.abs(y) > 0.62 || Math.abs(x) > wide * 1.15) return;
    const i = x > 0 ? goal : goal - 1;
    if (i < 0 || i >= leaves) return;
    const leaf = flying.get(i) ?? { t: x > 0 ? 0 : 1 };
    Object.assign(leaf, { held: true, want: leaf.t, skew: 0, lead: 1 });
    flying.set(i, leaf);
    drag = { i, leaf, start: e.clientX, right: x > 0, moved: false, x: e.clientX, time: e.timeStamp, speed: 0, y };
    canvas.setPointerCapture(e.pointerId);
    layer.wake();
  });
  layer.listen(canvas, "pointermove", (e) => {
    const [x, y] = paperPoint(e);
    if (!drag) { canvas.style.cursor = Math.abs(y) < 0.6 && Math.abs(x) < wide * 1.1 ? "grab" : ""; return; }
    if (Math.abs(e.clientX - drag.start) > 5) drag.moved = true;
    drag.speed = (e.clientX - drag.x) / Math.max(1, e.timeStamp - drag.time);
    Object.assign(drag, { x: e.clientX, time: e.timeStamp });
    if (drag.moved) { drag.leaf.want = Math.acos(clamp(x / wide, -1, 1)) / Math.PI; drag.leaf.skew = clamp(drag.y * -0.35 + (y - drag.y) * 0.2, -0.22, 0.22); }
    canvas.style.cursor = "grabbing";
    layer.wake();
  });
  const release = () => {
    if (!drag) return;
    const { i, leaf, moved, speed } = drag, wasRight = drag.right;
    drag = null;
    canvas.style.cursor = "";
    const to = !moved ? (wasRight ? 1 : 0) : Math.abs(speed) > 0.4 ? (speed < 0 ? 1 : 0) : leaf.t > 0.5 ? 1 : 0;
    send(i, to);
    if (goal !== i + to) { goal = i + to; turned(); }
  };
  for (const name of ["pointerup", "pointercancel"]) layer.listen(canvas, name, release);
  let rolled = 0;
  layer.listen(canvas, "wheel", (e) => { e.preventDefault(); rolled += e.deltaY + e.deltaX; if (Math.abs(rolled) > 60) { rolled > 0 ? next() : previous(); rolled = 0; } }, { passive: false });

  const paper = [0.985, 0.98, 0.96];
  const bind = (unitAt, n) => { gl.activeTexture(gl.TEXTURE0 + unitAt); const texture = textures.get(n); gl.bindTexture(gl.TEXTURE_2D, texture ?? blank); return texture && n <= doc.pages ? 1 : 0; };
  const draw = ({ t, bend = 0, skew = 0, lift = 0, frontPage = 0, backPage = 0, plain = 0, shade = [0, 0, 0, 0], side = 0, grow = [0, 0], w = wide, x = shift }) => {
    gl.uniform1f(at.turn, t); gl.uniform1f(at.bend, bend); gl.uniform1f(at.skew, skew); gl.uniform1f(at.lift, lift); gl.uniform1f(at.shift, x); gl.uniform1f(at.wide, w);
    gl.uniform1f(at.plain, plain); gl.uniform4f(at.shade, ...shade); gl.uniform1f(at.side, side); gl.uniform2f(at.grow, ...grow); gl.uniform3f(at.paper, ...paper);
    gl.uniform1f(at.hasFront, bind(0, frontPage)); gl.uniform1f(at.hasBack, bind(1, backPage));
    gl.drawElements(gl.TRIANGLES, order.length, gl.UNSIGNED_SHORT, 0);
  };
  let frames = 0;
  layer.loop((dt) => {
    frames++;
    const calm = reduced();
    for (const [i, leaf] of flying) {
      if (leaf.held) { leaf.t += (leaf.want - leaf.t) * Math.min(1, dt * 16); continue; }
      leaf.time += calm ? 1 : dt / 0.72;
      const k = ease(clamp(leaf.time, 0, 1));
      leaf.t = leaf.from + (leaf.to - leaf.from) * k;
      leaf.skew *= 1 - Math.min(1, dt * 5);
      leaf.lead += (-1 - leaf.lead) * Math.min(1, dt * 7);
      if (leaf.time >= 1) flying.delete(i);
    }
    const low = flying.size ? Math.min(...flying.keys()) : goal, high = flying.size ? Math.max(...flying.keys()) + 1 : goal;
    const leftPage = low * 2, rightPage = high * 2 + 1;
    const near = [leftPage, rightPage, ...[...flying.keys()].flatMap((i) => [i * 2 + 1, i * 2 + 2]), goal * 2, goal * 2 + 1, goal * 2 + 2, goal * 2 + 3, goal * 2 - 1, goal * 2 - 2, goal * 2 + 4, goal * 2 + 5];
    wanted = [...new Set(near)].filter((n) => n >= 1 && n <= doc.pages);
    feed();
    const place = goal === 0 && !flying.size ? -wide / 2 : goal === leaves && !flying.size ? wide / 2 : 0;
    shift += (place - shift) * Math.min(1, dt * (calm ? 60 : 6));
    if (Math.abs(place - shift) < 0.0004) shift = place;

    const aspect = canvas.w / canvas.h;
    fov = 2 * Math.atan(Math.max(0.255, (wide * 1.12) / 2.35 / aspect));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(at.view, false, multiply(perspective(fov, aspect, 0.1, 10), cameraMatrix(eye, right, up, forward)));
    const hasLeft = low > 0, hasRight = high < leaves;
    gl.depthMask(false);
    const span = wide * (hasLeft && hasRight ? 2.35 : 1.35);
    draw({ t: 0, plain: 2, w: span, lift: -0.05, x: shift + (hasLeft ? -wide * (hasRight ? 1.17 : 1.17) : -wide * 0.17), grow: [0, -0.03] });
    gl.depthMask(true);
    const thick = (count) => Math.min(9, Math.ceil((count / Math.max(leaves, 40)) * 9));
    for (let i = hasLeft ? thick(low) : 0; i > 0; i--) draw({ t: 1, plain: 1 + i / 10, lift: -0.0035 * i, side: -1, grow: [0.0045 * i, -0.003 * i] });
    for (let i = hasRight ? thick(leaves - high) : 0; i > 0; i--) draw({ t: 0, plain: 1 + i / 10, lift: -0.0035 * i, side: 1, grow: [0.0045 * i, -0.003 * i] });
    let shadeLeft = [0, 0, 0, 0], shadeRight = [0, 0, 0, 0];
    for (const { t } of flying.values()) { const reach = Math.cos(t * Math.PI) * wide, dark = 0.3 * Math.sin(t * Math.PI); if (reach > 0) { if (dark > shadeRight[1]) shadeRight = [reach, dark, 0, 0]; if (shadeLeft[1] < dark * 0.35) shadeLeft = [wide * 0.25, dark * 0.35, 0, 0]; } else { if (dark > shadeLeft[1]) shadeLeft = [-reach, dark, 0, 0]; if (shadeRight[1] < dark * 0.35) shadeRight = [wide * 0.25, dark * 0.35, 0, 0]; } }
    if (hasLeft) draw({ t: 1, backPage: leftPage, shade: shadeLeft });
    if (hasRight) draw({ t: 0, frontPage: rightPage, shade: shadeRight });
    for (const [i, leaf] of flying) draw({ t: leaf.t, bend: 1.25 * leaf.lead, skew: leaf.skew, frontPage: i * 2 + 1, backPage: i * 2 + 2, lift: 0.002 * (1 + (high - i) * (1 - leaf.t) + (i - low) * leaf.t) });
    return flying.size > 0 || !!drag || shift !== place;
  });
  layer.stop(() => { gl.getExtension("WEBGL_lose_context")?.loseContext(); });
  show();
  layer.node.book = { next, previous, jump, state: () => ({ goal, flying: flying.size, loaded: textures.size, frames, playing }) };
}
