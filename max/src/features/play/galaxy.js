/* Every page of the document in one 3D space. All pages are drawn with one call from one large picture, so thousands are no problem.
   The picture fills in steps: first a sketch of every page from its text, then the real pages, the near ones first. When nothing moves, nothing is drawn. */
import { app, clamp, el, found, iconButton, pageText, renderPage } from "../../core/api.js";
import { button, cameraMatrix, closeWhenLost, cross, dot, ease, fullCanvas, gameLayer, makeProgram, multiply, openGl, perspective, reduced, rgb, rng, stillHere, theme, unit } from "./util.js";

const CARD_VERTEX = `
in vec2 corner; in vec3 fromAt, fromRight, fromUp, toAt, toRight, toUp; in vec4 cell; in vec4 look;
uniform mat4 view; uniform float mixed, facingFrom, facingTo; uniform vec3 camRight, camUp, eye; uniform vec2 card;
out vec2 uv, spot; out vec3 state; out float far, sheen;
void main() {
  float k = clamp(mixed * 1.35 - look.w * 0.35, 0.0, 1.0); k = k * k * (3.0 - 2.0 * k);
  vec3 center = mix(fromAt, toAt, k); center.y += sin(k * 3.14159) * look.w * 1.6;
  vec3 r = normalize(mix(mix(fromRight, camRight, facingFrom), mix(toRight, camRight, facingTo), k) + vec3(1e-5));
  vec3 u = normalize(mix(mix(fromUp, camUp, facingFrom), mix(toUp, camUp, facingTo), k) + vec3(0.0, 1e-5, 0.0));
  float size = 1.0 + 0.10 * look.y + 0.14 * look.z;
  vec2 edge = corner * 1.16;
  vec3 at = center + (r * edge.x * card.x + u * edge.y * card.y) * size;
  spot = edge; uv = cell.xy + (edge * vec2(1.0, -1.0) + 0.5) * cell.zw; // runs over the edge, where the light around the page is drawn
  state = look.xyz; far = distance(eye, center);
  sheen = abs(dot(normalize(cross(r, u)), normalize(eye - center)));
  gl_Position = view * vec4(at, 1.0);
}`;
const CARD_FRAGMENT = `
in vec2 uv, spot; in vec3 state; in float far, sheen; out vec4 color;
uniform sampler2D atlas; uniform vec3 glow; uniform float searching, pulse;
void main() {
  vec2 out2 = abs(spot) - 0.5; float outside = max(out2.x, out2.y);
  float hit = state.y, fog = exp(-far * 0.012);
  if (outside > 0.0) {
    float halo = pow(1.0 - clamp(outside / 0.08, 0.0, 1.0), 2.0) * max(hit * (0.75 + 0.25 * pulse), state.z * 0.9);
    if (halo < 0.02) discard;
    color = vec4(glow * halo, halo * 0.3) * fog; return;
  }
  vec3 paper = mix(vec3(0.62, 0.66, 0.75), texture(atlas, uv).rgb, state.x);
  if (!gl_FrontFacing) paper = vec3(0.80, 0.81, 0.86);
  float light = (0.62 + 0.38 * sheen) * mix(1.0, mix(0.20, 1.0, hit), searching);
  color = vec4(mix(vec3(0.02, 0.025, 0.06), paper * light, fog), 1.0);
}`;
const STAR_VERTEX = `in vec4 star; uniform mat4 view; uniform vec3 eye; out float bright; void main() { bright = star.w; gl_Position = view * vec4(star.xyz + eye, 1.0); gl_PointSize = 1.0 + star.w * 2.2; }`;
const STAR_FRAGMENT = `in float bright; out vec4 color; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = (1.0 - d) * bright; if (a <= 0.0) discard; color = vec4(vec3(0.75, 0.83, 1.0) * a, a); }`;
const QUAD = [-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5];

/** Where the pages stand in each layout: [position, right, up] per page, a start for the camera, and whether pages turn to the viewer. */
function layouts(count, wide) {
  const random = rng(11), golden = Math.PI * (3 - Math.sqrt(5)), Y = [0, 1, 0];
  return {
    galaxy: { name: "Galaxy", facing: 1, make: () => {
      const reach = 0.9 + Math.sqrt(count) * 1.05;
      return { eye: [0, 0.8 + reach * 0.6, 1.4 + reach * 1.15], look: [0, 0, 0], places: Array.from({ length: count }, (_, i) => {
        const part = Math.sqrt((i + 0.6) / count), arm = (i % 3) * ((2 * Math.PI) / 3), turn = arm + part * 5.2 + (random() - 0.5) * 0.42, r = 1.2 + part * reach;
        return [[Math.cos(turn) * r, (random() - 0.5) * Math.min(1, reach / 8) * (2.4 * (1 - part) + 0.5), Math.sin(turn) * r], [1, 0, 0], Y];
      }) };
    } },
    sphere: { name: "Sphere", facing: 0, make: () => {
      const r = Math.max(2.2, Math.sqrt(count * wide * 1.45 / (4 * Math.PI)) * 1.12);
      return { eye: [0, 0.2, r * 2.5], look: [0, 0, 0], places: Array.from({ length: count }, (_, i) => {
        const y = 1 - (2 * (i + 0.5)) / count, k = Math.sqrt(1 - y * y), n = [Math.sin(golden * i) * k, y, Math.cos(golden * i) * k], right = unit(cross(Y, n));
        return [n.map((v) => v * r), right, cross(n, right)];
      }) };
    } },
    tunnel: { name: "Tunnel", facing: 0, make: () => {
      const around = clamp(Math.round(Math.sqrt(count) * 0.55), 6, 14), r = Math.max(1.5, (around * wide * 1.12) / (2 * Math.PI));
      return { eye: [0, 0, 2.6], look: [0, 0, -8], places: Array.from({ length: count }, (_, i) => {
        const turn = (i / around) * 2 * Math.PI + Math.PI * 0.5, z = -Math.floor(i / around) * 1.14 - (i % around) * (1.14 / around);
        const inward = [-Math.cos(turn), -Math.sin(turn), 0];
        return [[Math.cos(turn) * r, Math.sin(turn) * r, z], unit(cross([0, 0, -1], inward)), [0, 0, -1]];
      }) };
    } },
    wall: { name: "Wall", facing: 0, make: () => {
      const columns = Math.max(3, Math.ceil(Math.sqrt((count * 1.9) / wide))), rows = Math.ceil(count / columns), w = wide * 1.1, bend = Math.max(14, columns * w * 0.75);
      return { eye: [0, 0, Math.max(2.2, Math.min(rows * 0.98, 15))], look: [0, 0, 0], places: Array.from({ length: count }, (_, i) => {
        const a = (((i % columns) - (columns - 1) / 2) * w) / bend, y = ((rows - 1) / 2 - Math.floor(i / columns)) * 1.1;
        return [[Math.sin(a) * bend, y, bend - Math.cos(a) * bend], [Math.cos(a), 0, Math.sin(a)], Y];
      }) };
    } },
  };
}

export async function open() {
  const { doc, view } = app, count = doc.pages;
  const size = (await doc.pdf.getPage(1)).getViewport({ scale: 1 }), wide = clamp(size.width / size.height, 0.4, 2);
  if (!stillHere(doc)) return;
  const plans = layouts(count, wide);
  let layout = "galaxy", picked = -1, hovered = -1;
  const seg = el("div", { className: "seg" }, ...Object.entries(plans).map(([id, plan], i) => el("button", { type: "button", title: `${plan.name} (press ${i + 1})`, textContent: plan.name, dataset: { id }, onclick: () => { arrange(id); layer.root.focus(); } })));
  const search = el("input", { type: "search", placeholder: "Search: pages light up", "aria-label": "Search: pages with a match light up", value: found.query ?? "" });
  const total = el("span", { className: "play-count", "aria-live": "polite" });
  const layer = gameLayer({ title: "Page galaxy", className: "play-galaxy", controls: [seg, search, total, iconButton("left", "Previous page with a match", () => nextMatch(-1)), iconButton("right", "Next page with a match", () => nextMatch(1))],
    help: "Drag to look around, scroll or use W A S D to fly. Click a page to go to it, click again to open it.", onKey(e) {
      if (e.target === search) { if (e.key === "Enter") nextMatch(e.shiftKey ? -1 : 1); return; }
      const id = Object.keys(plans)[Number(e.key) - 1];
      if (id) arrange(id);
      if (e.key === "Enter" && picked >= 0 && !e.target.closest?.("button")) openPage(picked);
      if (e.key === "n" || e.key === "N") visit(clamp(picked + (e.shiftKey ? -1 : 1), 0, count - 1));
      if (e.key.startsWith("Arrow")) e.preventDefault();
    } });
  const card = el("div", { className: "play-galaxy-card", hidden: true });
  layer.root.append(card);
  const canvas = fullCanvas(layer), gl = openGl(canvas, { alpha: false });
  if (!gl) return layer.close();
  closeWhenLost(layer, canvas);
  const cards = makeProgram(gl, CARD_VERTEX, CARD_FRAGMENT), stars = makeProgram(gl, STAR_VERTEX, STAR_FRAGMENT);

  /* One large picture with a cell for every page. Its cells are as large as the number of pages allows. */
  const side = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE)), tall = 1 / wide;
  let across = 1;
  while (Math.floor(side / (Math.floor(side / across) * tall)) * across < count) across++;
  const STEPS = 4, eights = (v) => Math.max(8, Math.floor(v / 8) * 8); // a cell can be halved three times without touching its neighbours
  const cw = eights(Math.min(side / across, 512)), ch = eights(cw * tall);
  const cellOf = (i) => [(i % across) * cw, Math.floor(i / across) * ch];
  const atlas = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, atlas);
  gl.texStorage2D(gl.TEXTURE_2D, STEPS, gl.RGB8, side, side);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  /* One small canvas for each size of a cell, used again for every page. Only the cell of the page is sent to the graphics card, never the whole picture. */
  const cells = Array.from({ length: STEPS }, (_, i) => { const cell = el("canvas", { width: cw >> i, height: ch >> i }), pen = cell.getContext("2d", { alpha: false, willReadFrequently: true }); pen.imageSmoothingQuality = "high"; return { cell, pen }; });
  const sendCell = (i) => {
    const [x, y] = cellOf(i);
    gl.bindTexture(gl.TEXTURE_2D, atlas);
    for (let step = 0; step < STEPS; step++) {
      if (step) cells[step].pen.drawImage(cells[step - 1].cell, 0, 0, cw >> step, ch >> step);
      gl.texSubImage2D(gl.TEXTURE_2D, step, x >> step, y >> step, gl.RGB, gl.UNSIGNED_BYTE, cells[step].cell);
    }
  };

  const attribute = (program, name, buffer, size, stride = 0, offset = 0, each = 1) => { const at = gl.getAttribLocation(program, name); if (at < 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, offset); gl.vertexAttribDivisor(at, each); };
  const buffer = (data, use = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), use); return b; };
  const cardArray = gl.createVertexArray();
  gl.bindVertexArray(cardArray);
  attribute(cards.program, "corner", buffer(QUAD), 2, 0, 0, 0);
  let from = new Float32Array(count * 9), to = new Float32Array(count * 9);
  const fromBuffer = buffer(from, gl.DYNAMIC_DRAW), toBuffer = buffer(to, gl.DYNAMIC_DRAW);
  for (const [prefix, b] of [["from", fromBuffer], ["to", toBuffer]]) ["At", "Right", "Up"].forEach((name, i) => attribute(cards.program, prefix + name, b, 3, 36, i * 12));
  attribute(cards.program, "cell", buffer(Array.from({ length: count }, (_, i) => { const [x, y] = cellOf(i); return [(x + 1) / side, (y + 1) / side, (cw - 2) / side, (ch - 2) / side]; }).flat()), 4);
  const looks = new Float32Array(count * 4), random = rng(3); // drawn?, match, hover, delay
  for (let i = 0; i < count; i++) looks[i * 4 + 3] = random();
  let dirtyFrom = count, dirtyTo = -1;
  const fading = [];
  const setLook = (i, part, value) => { if (looks[i * 4 + part] === value) return; looks[i * 4 + part] = value; dirtyFrom = Math.min(dirtyFrom, i); dirtyTo = Math.max(dirtyTo, i); };
  const looksBuffer = buffer(looks, gl.DYNAMIC_DRAW);
  attribute(cards.program, "look", looksBuffer, 4);
  const starArray = gl.createVertexArray();
  gl.bindVertexArray(starArray);
  const starData = Array.from({ length: 1600 }, () => { const n = unit([random() - 0.5, random() - 0.5, random() - 0.5]); return [...n.map((v) => v * 90), 0.15 + random() ** 3 * 0.85]; });
  attribute(stars.program, "star", buffer(starData.flat()), 4, 0, 0, 0);

  /* Camera and flights */
  let eye = [0, 0, 5], yaw = 0, pitch = 0, flight = null, mixed = 1, facingFrom = 1, facingTo = 1, spin = 0, touched = 0, turning = 1, litAt = -10, clock = 0;
  const speed = [0, 0, 0];
  const touch = () => { touched = clock; layer.wake(); };
  const direction = () => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  const anglesTo = (d) => [Math.atan2(d[0], -d[2]), Math.asin(clamp(d[1], -1, 1))];
  const near = (a, b) => b + Math.round((a - b) / (2 * Math.PI)) * 2 * Math.PI;
  const fly = (goal, look, seconds = 1.5) => { const [y, p] = anglesTo(unit(look.map((v, i) => v - goal[i]))); flight = { time: 0, seconds: reduced() ? 0.01 : seconds, from: [...eye, yaw, pitch], to: [...goal, near(yaw, y), clamp(p, -1.5, 1.5)] }; speed.fill(0); touch(); };
  function arrange(id, first = false) {
    layout = id;
    const plan = plans[id], made = (plan.ready ??= plan.make());
    from = first ? from : to.slice();
    to = new Float32Array(made.places.flatMap(([at, right, up]) => [...at, ...right, ...up]));
    if (first) from = to.map((v, i) => (i % 9 < 3 ? v * 0.05 : v));
    for (const [b, data] of [[fromBuffer, from], [toBuffer, to]]) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); }
    facingFrom = facingTo;
    facingTo = plan.facing;
    mixed = reduced() ? 1 : 0;
    pick(-1);
    if (first) { eye = made.eye.map((v) => v * 1.7); [yaw, pitch] = anglesTo(unit(made.look.map((v, i) => v - eye[i]))); }
    fly(made.eye, made.look, 1.9);
    for (const node of seg.children) node.setAttribute("aria-pressed", node.dataset.id === id);
  }
  /** Where a page stands now, and its directions. */
  const placeOf = (i) => {
    let at = [to[i * 9], to[i * 9 + 1], to[i * 9 + 2]], right = [to[i * 9 + 3], to[i * 9 + 4], to[i * 9 + 5]], up = [to[i * 9 + 6], to[i * 9 + 7], to[i * 9 + 8]];
    if (facingTo) { const f = direction(); right = unit(cross(f, [0, 1, 0])); up = cross(right, f); }
    return { at: spun(at), right, up };
  };
  const spun = ([x, y, z]) => (layout === "galaxy" ? [x * Math.cos(spin) - z * Math.sin(spin), y, x * Math.sin(spin) + z * Math.cos(spin)] : [x, y, z]);
  function pick(i) {
    if (picked >= 0) setLook(picked, 2, 0);
    picked = i;
    card.hidden = i < 0;
    touch();
    if (i < 0) return;
    const quote = el("p");
    pageText(doc, i + 1).then((text) => { if (picked === i) quote.textContent = text.replace(/\s+/g, " ").slice(0, 130); });
    card.replaceChildren(el("strong", { textContent: `Page ${i + 1}` }), quote, button(`Open page ${i + 1} (Enter)`, () => openPage(i)));
    sharpen(i);
  }
  function visit(i) {
    pick(i);
    const { at, right, up } = placeOf(i);
    const gap = Math.max(1.35, (1.15 * wide) / (2 * Math.tan(0.5) * Math.min(1.8, canvas.w / canvas.h)) + 0.5);
    let n = facingTo ? unit(eye.map((v, k) => v - at[k])) : cross(right, up);
    if (facingTo) { n[1] *= 0.3; n = unit(n); }
    fly(at.map((v, k) => v + n[k] * gap), at, 1.3);
  }
  function openPage(i) { layer.close(); view.goTo(i + 1); }

  /* Step 1: a sketch of every page, made from the lengths of its lines. Some milliseconds for a hundred pages. */
  let sketchAt = 0;
  const sketch = (budget) => {
    const began = performance.now(), { pen } = cells[0];
    while (sketchAt < count && performance.now() - began < budget) {
      const i = sketchAt++, raw = doc.index.pages[i];
      if (looks[i * 4] || !raw) continue;
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, cw, ch);
      pen.fillStyle = "#a9adb5";
      const line = Math.max(2, ch / 52);
      let y = ch * 0.09;
      for (let at = 0; at < raw.length && y < ch * 0.92;) {
        let end = raw.indexOf("\n", at);
        if (end < 0) end = raw.length;
        for (let left = end - at; left > 0 && y < ch * 0.92; left -= 90) { pen.fillRect(cw * 0.12, y, cw * 0.76 * Math.min(1, left / 90), line * 0.55); y += line; }
        at = end + 1;
      }
      sendCell(i);
      setLook(i, 0, 0.6);
    }
    return sketchAt < count;
  };
  if (doc.index.done < count) doc.index.ready.then(() => { if (!layer.closed) { sketchAt = 0; layer.wake(); } }); // the text of a new file comes a little later
  /* Step 2: the real pages, those near the camera first. The visited one is drawn once more in full sharpness (step 3). */
  let busy = 0, close = null, sorted = 0;
  const waiting = Array.from({ length: count }, (_, i) => i), order = new Float32Array(count);
  const sort = () => { // the best page comes last, so that it is quick to take
    const f = direction(), c = Math.cos(layout === "galaxy" ? spin : 0), s = Math.sin(layout === "galaxy" ? spin : 0);
    for (const i of waiting) {
      const px = to[i * 9], pz = to[i * 9 + 2], x = px * c - pz * s - eye[0], y = to[i * 9 + 1] - eye[1], z = px * s + pz * c - eye[2];
      order[i] = Math.hypot(x, y, z) - 0.6 * (x * f[0] + y * f[1] + z * f[2]) - (looks[i * 4 + 1] ? 5 : 0);
    }
    waiting.sort((a, b) => order[b] - order[a]);
  };
  const drawPages = () => {
    const most = flight || drag || mixed < 1 ? 1 : 3; // movement goes first
    while (busy < most && waiting.length && !layer.closed) {
      if (sorted-- <= 0) { sort(); sorted = 30; }
      const i = waiting.pop();
      busy++;
      renderPage(doc, i + 1, { width: cw, annotations: false }).then((picture) => {
        if (layer.closed) return;
        const { pen } = cells[0], shape = picture.width / picture.height, w = Math.min(1, shape / wide), h = Math.min(1, wide / shape);
        pen.fillStyle = "#fff";
        pen.fillRect(0, 0, cw, ch);
        pen.drawImage(picture, (cw * (1 - w)) / 2, (ch * (1 - h)) / 2, cw * w, ch * h);
        picture.width = 0; // gives the memory back at once
        sendCell(i);
        setLook(i, 0, 0.6);
        fading.push(i);
        if (count > 60 && Math.abs(i + 1 - view.page) > 3) doc.pdf.getPage(i + 1).then((page) => page.cleanup()).catch(() => {});
      }).catch(() => {}).finally(() => { busy--; if (!layer.closed) { drawPages(); layer.wake(); } });
    }
  };
  const closeArray = gl.createVertexArray();
  gl.bindVertexArray(closeArray);
  const closePlace = buffer(new Float32Array(9), gl.DYNAMIC_DRAW), closeTexture = gl.createTexture();
  attribute(cards.program, "corner", buffer(QUAD), 2, 0, 0, 0);
  for (const prefix of ["from", "to"]) ["At", "Right", "Up"].forEach((name, i) => attribute(cards.program, prefix + name, closePlace, 3, 36, i * 12));
  attribute(cards.program, "cell", buffer([0, 0, 1, 1]), 4);
  attribute(cards.program, "look", buffer([1, 1, 0.6, 0]), 4);
  async function sharpen(i) {
    close = null;
    const picture = await renderPage(doc, i + 1, { width: 1100 }).catch(() => null);
    if (!picture || layer.closed || picked !== i) return;
    const sheet = el("canvas", { width: 1100, height: Math.round(1100 / wide) }), pen = sheet.getContext("2d"), k = Math.min(sheet.width / picture.width, sheet.height / picture.height);
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, sheet.width, sheet.height);
    pen.drawImage(picture, (sheet.width - picture.width * k) / 2, (sheet.height - picture.height * k) / 2, picture.width * k, picture.height * k);
    gl.bindTexture(gl.TEXTURE_2D, closeTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, sheet);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    close = i;
    layer.wake();
  }

  /* Search */
  let matches = [];
  const light = () => {
    const query = search.value.trim();
    matches = query ? [...new Set(doc.index.search(query, { limit: 100000 }).map((hit) => hit.page - 1))] : [];
    const has = new Set(matches);
    for (let i = 0; i < count; i++) setLook(i, 1, has.has(i) ? 1 : 0);
    litAt = clock;
    touch();
    total.textContent = !query ? "" : matches.length ? `${matches.length} of ${count} pages` : "No page has this";
  };
  const nextMatch = (by) => { if (matches.length) visit(by > 0 ? matches.find((i) => i > picked) ?? matches[0] : matches.findLast((i) => i < picked) ?? matches.at(-1)); };
  search.oninput = light;

  /* Hand */
  const rayAt = (e) => {
    const box = canvas.getBoundingClientRect(), f = direction(), right = unit(cross(f, [0, 1, 0])), up = cross(right, f), t = Math.tan(FOV / 2);
    const x = (((e.clientX - box.left) / box.width) * 2 - 1) * t * (canvas.w / canvas.h), y = (1 - ((e.clientY - box.top) / box.height) * 2) * t;
    return unit([0, 1, 2].map((i) => f[i] + right[i] * x + up[i] * y));
  };
  const pageUnder = (e) => {
    const ray = rayAt(e), c = Math.cos(layout === "galaxy" ? spin : 0), s = Math.sin(layout === "galaxy" ? spin : 0), reach = (wide * wide + 1) / 4 * 1.05;
    let best = -1, distance = Infinity;
    for (let i = 0; i < count; i++) {
      const px = to[i * 9], pz = to[i * 9 + 2], x = px * c - pz * s - eye[0], y = to[i * 9 + 1] - eye[1], z = px * s + pz * c - eye[2], along = x * ray[0] + y * ray[1] + z * ray[2];
      if (x * x + y * y + z * z - along * along > reach || along < -1) continue; // the ray passes it by
      const { at, right, up } = placeOf(i), n = cross(right, up), slope = dot(ray, n);
      if (Math.abs(slope) < 1e-4) continue;
      const k = dot(at.map((v, j) => v - eye[j]), n) / slope;
      if (k < 0.05 || k > distance) continue;
      const d = ray.map((v, j) => eye[j] + v * k - at[j]);
      if (Math.abs(dot(d, right)) < wide / 2 && Math.abs(dot(d, up)) < 0.5) { best = i; distance = k; }
    }
    return best;
  };
  const FOV = 1;
  let drag = null, pointer = null;
  const keys = new Set();
  layer.listen(canvas, "pointerdown", (e) => { touch(); drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); });
  layer.listen(canvas, "pointermove", (e) => {
    touch();
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved > 5) { flight = null; yaw -= dx * 0.0032; pitch = clamp(pitch + dy * 0.0032, -1.5, 1.5); }
      Object.assign(drag, { x: e.clientX, y: e.clientY });
      return;
    }
    pointer = { clientX: e.clientX, clientY: e.clientY }; // looked at once in the next frame, however often the mouse reports
  });
  layer.listen(canvas, "pointerleave", () => { pointer = null; hover(-1); layer.wake(); });
  layer.listen(canvas, "pointercancel", () => { drag = null; });
  const hover = (now) => {
    if (now === hovered) return;
    if (hovered >= 0 && hovered !== picked) setLook(hovered, 2, 0);
    hovered = now;
    if (now >= 0) setLook(now, 2, 1);
    canvas.style.cursor = now >= 0 ? "pointer" : "grab";
    canvas.title = now >= 0 ? `Page ${now + 1}` : "";
  };
  layer.listen(canvas, "pointerup", (e) => { const click = drag && drag.moved <= 5; drag = null; if (!click) return; const i = pageUnder(e); if (i < 0) return pick(-1); if (i === picked) openPage(i); else visit(i); });
  layer.listen(canvas, "wheel", (e) => { e.preventDefault(); touch(); flight = null; const f = rayAt(e), k = clamp(-e.deltaY * 0.012, -2.5, 2.5) * (1 + Math.min(4, Math.hypot(...eye) * 0.05)); for (let i = 0; i < 3; i++) speed[i] += f[i] * k; }, { passive: false });
  layer.listen(window, "keydown", (e) => { if (e.target !== search && !e.ctrlKey) { keys.add(e.key.toLowerCase()); touch(); } });
  layer.listen(window, "keyup", (e) => keys.delete(e.key.toLowerCase()));
  layer.listen(window, "blur", () => keys.clear());

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const accent = rgb(theme("accent"));
  const drawCards = (n, texture) => {
    const { at } = cards;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1f(at.mixed, n === 1 ? 1 : mixed);
    gl.uniform1f(at.facingFrom, n === 1 ? 0 : facingFrom);
    gl.uniform1f(at.facingTo, n === 1 ? 0 : facingTo);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
  };
  arrange("galaxy", true);
  light();
  let frames = 0;
  const MOVES = ["w", "a", "s", "d", "q", "e", "arrowup", "arrowdown", "arrowleft", "arrowright"], still = reduced();
  layer.loop((dt, time) => {
    frames++;
    clock = time;
    const moving = flight || drag || mixed < 1 || MOVES.some((key) => keys.has(key)) || Math.abs(speed[0]) + Math.abs(speed[1]) + Math.abs(speed[2]) > 0.002;
    if (flight) {
      flight.time += dt / flight.seconds;
      const k = ease(clamp(flight.time, 0, 1)), now = flight.from.map((v, i) => v + (flight.to[i] - v) * k);
      eye = now.slice(0, 3);
      [yaw, pitch] = now.slice(3);
      if (flight.time >= 1) flight = null;
    } else {
      const f = direction(), right = unit(cross(f, [0, 1, 0])), push = dt * (keys.has("shift") ? 60 : 22);
      const go = (d, k) => { for (let i = 0; i < 3; i++) speed[i] += d[i] * k * push; };
      if (keys.has("w") || keys.has("arrowup")) go(f, 1);
      if (keys.has("s") || keys.has("arrowdown")) go(f, -1);
      if (keys.has("d") || keys.has("arrowright")) go(right, 1);
      if (keys.has("a") || keys.has("arrowleft")) go(right, -1);
      if (keys.has("e")) go([0, 1, 0], 1);
      if (keys.has("q")) go([0, 1, 0], -1);
    }
    for (let i = 0; i < 3; i++) { eye[i] += speed[i] * dt * 3; speed[i] *= Math.exp(-dt * 4); }
    mixed = Math.min(1, mixed + dt / 1.6);
    // The galaxy turns slowly. It comes to rest while a page is looked at, and some time after the last touch.
    const turns = layout === "galaxy" && !still && picked < 0 && hovered < 0 && !drag && time - touched < 20;
    turning += ((turns ? 1 : 0) - turning) * Math.min(1, dt * 2);
    if (!turns && turning < 0.004) turning = 0;
    if (layout === "galaxy") spin += dt * 0.025 * turning;
    if (!moving) speed.fill(0);
    if (pointer && !drag) { hover(pageUnder(pointer)); if (!moving && !turning) pointer = null; }
    for (let k = fading.length - 1; k >= 0; k--) { const i = fading[k], next = still ? 1 : Math.min(1, looks[i * 4] + dt * 1.6); setLook(i, 0, next); if (next === 1) fading.splice(k, 1); }
    const sketching = sketch(3);
    if (dirtyTo >= 0) { gl.bindBuffer(gl.ARRAY_BUFFER, looksBuffer); gl.bufferSubData(gl.ARRAY_BUFFER, dirtyFrom * 16, looks, dirtyFrom * 4, (dirtyTo - dirtyFrom + 1) * 4); dirtyFrom = count; dirtyTo = -1; }
    if (moving) sorted = Math.min(sorted, 5);
    drawPages();
    const glows = matches.length && !still && time - litAt < 6;

    const f = direction(), right = unit(cross(f, [0, 1, 0])), up = cross(right, f), projection = perspective(FOV, canvas.w / canvas.h, 0.05, 240);
    const camera = multiply(projection, cameraMatrix(eye, right, up, f));
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.02, 0.025, 0.06, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(stars.program);
    gl.bindVertexArray(starArray);
    gl.depthMask(false);
    gl.uniformMatrix4fv(stars.at.view, false, camera);
    gl.uniform3f(stars.at.eye, ...eye);
    gl.drawArrays(gl.POINTS, 0, starData.length);
    gl.depthMask(true);
    gl.useProgram(cards.program);
    const { at } = cards, turn = layout === "galaxy" || mixed < 1 ? spin * (layout === "galaxy" ? 1 : 1 - mixed) : 0, c = Math.cos(turn), s = Math.sin(turn);
    const world = [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1];
    const back = (v) => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; // the camera, seen from the turning galaxy
    gl.uniformMatrix4fv(at.view, false, multiply(camera, world));
    gl.uniform3f(at.camRight, ...back(right)); gl.uniform3f(at.camUp, ...back(up)); gl.uniform3f(at.eye, ...back(eye));
    gl.uniform2f(at.card, wide, 1); gl.uniform3f(at.glow, ...accent); gl.uniform1f(at.searching, matches.length ? 1 : 0); gl.uniform1f(at.pulse, glows ? Math.sin((time - litAt) * 4) * Math.min(1, (6 - time + litAt) / 2) : 0);
    gl.bindVertexArray(cardArray);
    drawCards(count, atlas);
    if (close !== null && close === picked && mixed >= 1) {
      const place = placeOf(close), n = cross(place.right, place.up);
      gl.bindVertexArray(closeArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, closePlace);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([...place.at.map((v, i) => v + n[i] * 0.012), ...place.right, ...place.up]));
      gl.uniformMatrix4fv(at.view, false, camera);
      gl.uniform3f(at.eye, ...eye);
      drawCards(1, closeTexture);
    }
    return !!(moving || turns || turning || fading.length || sketching || glows || pointer);
  });
  layer.stop(() => { gl.getExtension("WEBGL_lose_context")?.loseContext(); });
  layer.node.galaxy = { arrange, visit, state: () => ({ layout, picked, close, waiting: waiting.length + busy, sketched: sketchAt, rests: !turning && !flight, hovered, matches: matches.length, frames, eye, flying: !!flight }) };
}
