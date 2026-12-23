/* Brick breaker: the bricks are the words of the page, where they are printed. */
import { app, clamp, db, el } from "../../core/api.js";
import { blip, button, fullCanvas, gameLayer, loop, needText, pagePicture, paperColor, reduced, soundButton, theme, wordBoxes } from "./util.js";

const W = 640; // the game is played in these units, whatever the window size
export async function open() {
  const { doc, view } = app;
  if (!(await needText((d) => d.index.pages.some((page) => page?.trim())))) return;
  const best = (await db.get("play", "bricks")) ?? { score: 0 };
  const score = el("span", { className: "play-count" }), top = el("span", { className: "play-count" });
  const pause = button("Pause", () => setPaused(!paused));
  const layer = gameLayer({ title: "Brick breaker", className: "play-bricks", controls: [score, top, pause, soundButton()], onKey(e) {
    if (e.target.closest?.("button")) return;
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); launch(); }
    if (e.key === "p" || e.key === "P") setPaused(!paused);
  } });
  const canvas = fullCanvas(layer), pen = canvas.getContext("2d");
  const notice = el("div", { className: "play-notice" });
  layer.root.append(notice);
  const say = (title, text, ...actions) => { notice.replaceChildren(el("strong", { textContent: title }), el("p", { textContent: text }), ...actions); notice.hidden = !title; };

  let page = view.page, H = 900, bricks = [], total = 0, picture = null, balls = [], bits = [], drops = [], flashes = [];
  let points = 0, lives = 3, over = false, paused = false, level = 0, loading = false, combo = 0, shake = 0, fire = 0, broad = 0;
  const paddle = { x: W / 2, want: W / 2, w: 96 };
  const keys = new Set();
  async function start(n) {
    loading = true;
    say(`Page ${n}`, "Getting the words ready…");
    let boxes = null;
    for (let tries = 0; tries < doc.pages; tries++, n = (n % doc.pages) + 1) { boxes = await wordBoxes(doc, n, W); if (boxes.words.length > 3) break; }
    const drawn = await pagePicture(doc, n, W * 2);
    if (layer.closed) return;
    page = n;
    level++;
    picture = drawn;
    H = Math.max(boxes.height + 190, 620);
    bricks = boxes.words.map((word) => ({ ...word, alive: true, paper: paperColor(drawn, word, drawn.width / W) }));
    total = bricks.length;
    bits = []; drops = []; flashes = [];
    loading = false;
    ready();
  }
  function ready() {
    combo = 0; fire = 0; broad = 0;
    balls = [{ x: paddle.x, y: H - 58, vx: 0, vy: 0, r: 8, stuck: true, trail: [] }];
    say(level === 1 && lives === 3 ? "Break every word" : `Page ${page}`, "Click, or press Space, to start. Move with the mouse or the arrow keys.");
  }
  function launch() {
    if (loading || over || paused) return;
    for (const ball of balls) if (ball.stuck) { ball.stuck = false; const angle = -Math.PI / 2 + (Math.random() - 0.5) * 0.7; ball.vx = Math.cos(angle) * speed(); ball.vy = Math.sin(angle) * speed(); }
    say("");
  }
  const speed = () => Math.min(760, 540 + level * 20);
  const setPaused = (on) => { if (over || loading) return; paused = on; pause.textContent = on ? "Go on" : "Pause"; if (on) say("Paused", "Press P to go on."); else if (!balls.some((ball) => ball.stuck)) say(""); else ready(); };

  /** A word goes to pieces: its picture is cut up, and it is wiped off the page. */
  function smash(word, ball) {
    word.alive = false;
    combo++;
    points += Math.round(word.text.length * 5 * (1 + Math.min(combo, 60) / 10));
    const k = picture.width / W, sheet = picture.getContext("2d");
    const n = clamp(Math.round(word.w / 9), 1, 7), w = word.w / n;
    if (bits.length < 520) for (let i = 0; i < n; i++) for (const half of [0, 1]) {
      const piece = el("canvas", { width: Math.max(1, Math.ceil(w * k)), height: Math.max(1, Math.ceil((word.h * k) / 2)) });
      piece.getContext("2d").drawImage(picture, (word.x + i * w) * k, (word.y + (half * word.h) / 2) * k, piece.width, piece.height, 0, 0, piece.width, piece.height);
      bits.push({ piece, x: word.x + (i + 0.5) * w, y: word.y + word.h * (0.25 + half / 2), w, h: word.h / 2, vx: (Math.random() - 0.5) * 190 + ball.vx * 0.16, vy: -Math.random() * 150 + ball.vy * 0.08, a: 0, va: (Math.random() - 0.5) * 11, life: 1.7 });
    }
    sheet.fillStyle = word.paper;
    sheet.fillRect(word.x * k - 1, word.y * k - 1, word.w * k + 2, word.h * k + 2);
    if (Math.random() < 0.035) drops.push({ x: word.x + word.w / 2, y: word.y, kind: ["wide", "balls", "fire", "balls"][Math.floor(Math.random() * 4)] });
  }
  function hitWords(ball) {
    let first = null;
    for (const word of bricks) {
      if (!word.alive) continue;
      const nx = clamp(ball.x, word.x, word.x + word.w), ny = clamp(ball.y, word.y, word.y + word.h);
      if ((ball.x - nx) ** 2 + (ball.y - ny) ** 2 < ball.r ** 2) { first = { word, nx, ny }; break; }
    }
    if (!first) return;
    const reach = fire > 0 ? 42 : 27;
    let count = 0;
    for (const word of bricks) if (word.alive) { const dx = clamp(first.nx, word.x, word.x + word.w) - first.nx, dy = clamp(first.ny, word.y, word.y + word.h) - first.ny; if (dx * dx + dy * dy < reach * reach) { smash(word, ball); count++; } }
    flashes.push({ x: first.nx, y: first.ny, r: reach, t: 0 });
    if (!reduced()) shake = Math.min(7, shake + count * 0.7);
    blip(60 + [0, 2, 4, 7, 9][combo % 5] + 12 * Math.min(2, Math.floor(combo / 5)), 0.14, 0.05);
    if (fire <= 0) {
      const dx = ball.x - first.nx, dy = ball.y - first.ny;
      if (Math.abs(dx) > Math.abs(dy)) ball.vx = Math.abs(ball.vx) * Math.sign(dx || 1); else ball.vy = Math.abs(ball.vy) * Math.sign(dy || -ball.vy || 1);
    }
  }
  function lose() {
    lives--;
    blip(43, 0.5, 0.09, "keys");
    if (lives > 0) return ready();
    over = true;
    const record = points > best.score;
    if (record) { best.score = points; db.set("play", "bricks", best); }
    say(record ? "New best result" : "Game over", `${points.toLocaleString("en")} points, ${level} ${level === 1 ? "page" : "pages"}.`, button("Play again", () => { over = false; points = 0; lives = 3; level = 0; start(view.page); }));
  }
  function move(dt) {
    if (keys.has("ArrowLeft") || keys.has("a")) paddle.want = paddle.x - 760 * dt * 4;
    if (keys.has("ArrowRight") || keys.has("d")) paddle.want = paddle.x + 760 * dt * 4;
    paddle.w += ((broad > 0 ? 170 : 96) - paddle.w) * Math.min(1, dt * 8);
    paddle.x += (paddle.want - paddle.x) * Math.min(1, dt * (keys.size ? 7 : 30));
    paddle.x = clamp(paddle.x, paddle.w / 2, W - paddle.w / 2);
    paddle.want = clamp(paddle.want, paddle.w / 2, W - paddle.w / 2);
    fire -= dt; broad -= dt;
    for (const ball of balls) {
      if (ball.stuck) { ball.x = paddle.x; ball.y = H - 40 - ball.r; continue; }
      ball.x += ball.vx * dt; ball.y += ball.vy * dt;
      if (ball.x < ball.r) { ball.x = ball.r; ball.vx = Math.abs(ball.vx); }
      if (ball.x > W - ball.r) { ball.x = W - ball.r; ball.vx = -Math.abs(ball.vx); }
      if (ball.y < ball.r) { ball.y = ball.r; ball.vy = Math.abs(ball.vy); }
      const surface = H - 40;
      if (ball.vy > 0 && ball.y + ball.r > surface && ball.y < surface + 16 && Math.abs(ball.x - paddle.x) < paddle.w / 2 + ball.r) {
        const angle = -Math.PI / 2 + clamp((ball.x - paddle.x) / (paddle.w / 2), -1, 1) * 1.05;
        ball.vx = Math.cos(angle) * speed(); ball.vy = Math.sin(angle) * speed(); ball.y = surface - ball.r;
        combo = 0;
        blip(50, 0.1, 0.05, "keys");
      }
      hitWords(ball);
      if (Math.abs(ball.vy) < 60) ball.vy = 60 * Math.sign(ball.vy || 1); // never flies sideways for ever
    }
    if (balls.length && balls.every((ball) => ball.y > H + 30)) { balls = []; return lose(); }
    balls = balls.filter((ball) => ball.y <= H + 30);
    for (const drop of drops) {
      drop.y += 170 * dt;
      if (drop.y > H - 50 && drop.y < H - 20 && Math.abs(drop.x - paddle.x) < paddle.w / 2 + 14) {
        drop.y = Infinity;
        points += 50;
        blip(84, 0.3, 0.06);
        if (drop.kind === "wide") broad = 14;
        if (drop.kind === "fire") fire = 7;
        if (drop.kind === "balls") for (const ball of balls.filter((b) => !b.stuck).slice(0, 3)) for (const turn of [-0.5, 0.5]) balls.push({ ...ball, trail: [], vx: ball.vx * Math.cos(turn) - ball.vy * Math.sin(turn), vy: ball.vx * Math.sin(turn) + ball.vy * Math.cos(turn) });
      }
    }
    drops = drops.filter((drop) => drop.y < H + 20);
    const left = bricks.reduce((n, word) => n + word.alive, 0);
    if (total && left <= Math.floor(total * 0.02)) {
      for (const word of bricks) if (word.alive) smash(word, balls[0] ?? { vx: 0, vy: 0 });
      points += 500;
      total = 0;
      balls = [];
      loading = true;
      say(`Page ${page} is clean`, "500 extra points.");
      setTimeout(() => { if (!layer.closed) start((page % doc.pages) + 1); }, reduced() ? 300 : 1300);
    }
  }
  const scaleNow = () => Math.min((canvas.h - 16) / H, (canvas.w - 24) / W);
  layer.listen(layer.root, "pointermove", (e) => { const box = canvas.getBoundingClientRect(), s = scaleNow(); paddle.want = (e.clientX - box.left - (canvas.w - W * s) / 2) / s; keys.clear(); });
  layer.listen(canvas, "pointerdown", launch);
  layer.listen(window, "keydown", (e) => { if (/^(Arrow(Left|Right)|a|d)$/.test(e.key)) { keys.add(e.key); if (e.key.startsWith("Arrow")) e.preventDefault(); } });
  layer.listen(window, "keyup", (e) => { if (keys.delete(e.key)) paddle.want = paddle.x; });
  layer.listen(window, "blur", () => { if (balls.some((ball) => !ball.stuck)) setPaused(true); });
  const accent = theme("accent");
  layer.stop(loop((dt) => {
    if (!paused && !loading) for (let i = 0; i < 4; i++) move(dt / 4);
    const s = scaleNow();
    score.textContent = `${points.toLocaleString("en")} points   ${"●".repeat(Math.max(0, lives))}${"○".repeat(3 - Math.max(0, lives))}`;
    score.setAttribute("aria-label", `${points} points, ${lives} balls left`);
    top.textContent = `Best ${Math.max(best.score, points).toLocaleString("en")}`;
    shake *= Math.exp(-dt * 9);
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.setTransform(s * canvas.k, 0, 0, s * canvas.k, ((canvas.w - W * s) / 2 + (Math.random() - 0.5) * shake) * canvas.k, (8 + (Math.random() - 0.5) * shake) * canvas.k);
    pen.save();
    pen.shadowColor = "rgb(0 0 0 / .35)";
    pen.shadowBlur = 24;
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, W, H);
    pen.restore();
    if (picture) pen.drawImage(picture, 0, 0, W, (picture.height / picture.width) * W);
    pen.save();
    pen.beginPath();
    pen.rect(0, 0, W, H);
    pen.clip();
    for (const bit of bits) { if (!paused) { bit.life -= dt; bit.vy += 620 * dt; bit.x += bit.vx * dt; bit.y += bit.vy * dt; bit.a += bit.va * dt; } pen.save(); pen.globalAlpha = clamp(bit.life, 0, 1); pen.globalCompositeOperation = "multiply"; pen.translate(bit.x, bit.y); pen.rotate(bit.a); pen.drawImage(bit.piece, -bit.w / 2, -bit.h / 2, bit.w, bit.h); pen.restore(); }
    bits = bits.filter((bit) => bit.life > 0 && bit.y < H + 20);
    for (const flash of flashes) { flash.t += dt * 4; pen.strokeStyle = accent; pen.globalAlpha = Math.max(0, 1 - flash.t); pen.lineWidth = 5 * (1 - flash.t) + 1; pen.beginPath(); pen.arc(flash.x, flash.y, flash.r * (0.4 + flash.t), 0, 7); pen.stroke(); }
    pen.globalAlpha = 1;
    flashes = flashes.filter((flash) => flash.t < 1);
    for (const drop of drops) { pen.fillStyle = "#141414"; pen.beginPath(); pen.roundRect(drop.x - 24, drop.y - 10, 48, 20, 10); pen.fill(); pen.fillStyle = "#ffe45c"; pen.font = "700 12px 'Hanken Grotesk', sans-serif"; pen.textAlign = "center"; pen.fillText({ wide: "Wide", balls: "+Balls", fire: "Fire" }[drop.kind], drop.x, drop.y + 4); }
    for (const ball of balls) {
      if (!ball.stuck && !paused) { ball.trail.push([ball.x, ball.y]); if (ball.trail.length > 14) ball.trail.shift(); }
      ball.trail.forEach(([x, y], i) => { pen.globalAlpha = (i / ball.trail.length) * 0.35; pen.fillStyle = fire > 0 ? "#ff6a2b" : "#141414"; pen.beginPath(); pen.arc(x, y, ball.r * (0.4 + (0.6 * i) / ball.trail.length), 0, 7); pen.fill(); });
      pen.globalAlpha = 1;
      pen.fillStyle = fire > 0 ? "#ff5a1c" : "#141414";
      pen.beginPath(); pen.arc(ball.x, ball.y, ball.r, 0, 7); pen.fill();
      pen.fillStyle = "rgb(255 255 255 / .7)";
      pen.beginPath(); pen.arc(ball.x - 2.5, ball.y - 2.5, 2.2, 0, 7); pen.fill();
    }
    pen.fillStyle = "#141414";
    pen.beginPath(); pen.roundRect(paddle.x - paddle.w / 2, H - 40, paddle.w, 13, 6.5); pen.fill();
    pen.fillStyle = "#ffe45c";
    pen.beginPath(); pen.roundRect(paddle.x - paddle.w / 2 + 12, H - 36, paddle.w - 24, 5, 2.5); pen.fill();
    pen.restore();
  }));
  layer.node.bricks = { state: () => ({ left: bricks.filter((word) => word.alive).length, total: bricks.length, points, lives, page, level, loading, balls: balls.length }), launch, aim: (x) => { paddle.want = x; paddle.x = x; }, ball: () => balls[0] };
  await start(page);
}
