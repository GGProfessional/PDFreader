// Checks the Play group in a browser. Usage: node test/play.check.mjs [--dir dist] [--port 5207] (fixtures in /tmp/fx, or --files folder)
import { build } from "esbuild";
import { browse } from "./browser.mjs";

const arg = (name, value) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? value : process.argv[at + 1]; };
const { page, open, errors, context, close } = await browse({ dir: arg("dir", "dist"), port: Number(arg("port", 5207)) });
let failed = 0, seen = 0;
const real = () => errors.filter((text) => !/GL Driver/.test(text)); // the software graphics of test machines warn about screenshots
async function check(name, fn) {
  let problem;
  try { const answer = await fn(); if (answer !== true) problem = JSON.stringify(answer); } catch (error) { problem = String(error).split("\n")[0]; }
  const fresh = real().slice(seen);
  seen += fresh.length;
  if (fresh.length) problem = `${problem ?? ""} page errors: ${fresh.join(" | ")}`;
  if (problem !== undefined) { failed++; await page.keyboard.press("Escape").catch(() => {}); }
  console.log(`${problem === undefined ? "ok  " : "FAIL"} ${name}${problem === undefined ? "" : `: ${problem}`}`);
}
const run = (id) => page.evaluate((name) => { folio.runCommand(`play-${name}`); }, id);
const hook = (name, method = "state", ...args) => page.evaluate(([n, m, a]) => { const out = document.querySelector(".overlay")?.[n]?.[m](...a); return out instanceof Promise ? null : out; }, [name, method, args]);
async function until(name, test, timeout = 9000) {
  const holds = new Function("s", `return ${test}`), end = Date.now() + timeout; // evaluated here: the app does not allow it in the page
  for (let state; ;) {
    state = await hook(name);
    if (state && holds(state)) return true;
    if (Date.now() > end) throw new Error(`waited for ${test}, got ${JSON.stringify(state)}`);
    await wait(40);
  }
}
const start = async (id, name = id) => { await run(id); await page.waitForFunction((n) => document.querySelector(".overlay")?.[n], name); };
const leave = async () => { await page.keyboard.press("Escape"); await page.waitForFunction(() => !document.querySelector(".overlay")); };
const wait = (ms) => page.waitForTimeout(ms);

try {
  await open(`${arg("files", "/tmp/fx")}/report-12.pdf`);

  await check("3D book turns pages with keys and by dragging", async () => {
    await start("book");
    await until("book", "s.loaded > 1");
    const first = (await hook("book")).goal;
    await page.keyboard.press("ArrowRight");
    await until("book", `s.goal === ${first + 1} && !s.flying`);
    const box = await page.locator(".overlay canvas").boundingBox();
    await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5, { steps: 6 });
    await page.mouse.up();
    await until("book", `s.goal === ${first + 2} && !s.flying`);
    await leave();
    return true;
  });
  await check("Page galaxy: four shapes, fly to a page, open it", async () => {
    await start("galaxy");
    for (const shape of ["sphere", "tunnel", "wall", "galaxy"]) { await hook("galaxy", "arrange", shape); await until("galaxy", `s.layout === "${shape}"`); }
    const before = (await hook("galaxy")).frames;
    await until("galaxy", `s.frames > ${before + 5}`);
    await hook("galaxy", "visit", 6);
    await until("galaxy", "s.picked === 6 && !s.flying");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector(".overlay") && folio.app.view.page === 7);
    return true;
  });
  await check("Brick breaker: the ball breaks words and counts points", async () => {
    await start("bricks");
    await until("bricks", "!s.loading && s.total > 50");
    await hook("bricks", "launch");
    const bot = await page.evaluateHandle(() => setInterval(() => { const game = document.querySelector(".overlay")?.bricks, ball = game?.ball(); if (ball) game.aim(ball.x); }, 16));
    await until("bricks", "s.points > 0 && s.left < s.total", 15000);
    await page.evaluate((id) => clearInterval(id), bot);
    await leave();
    return true;
  });
  await check("Gravity: words fall, stay whole and go back", async () => {
    await start("gravity");
    await until("gravity", "s.words > 50");
    await hook("gravity", "release");
    await until("gravity", "s.free === s.words");
    await wait(1500);
    const state = await hook("gravity");
    await hook("gravity", "putBack");
    await until("gravity", "s.free === 0");
    await leave();
    return (!state.broken && state.stretched < 6 && state.lowest <= state.height + 2) || state;
  });
  await check("Typing race: mistakes show, the result is kept", async () => {
    await start("typing");
    const goal = await hook("typing", "goal");
    await page.keyboard.type("#");
    if (!(await page.locator(".play-type-text .bad").count())) return "no red letter";
    await page.keyboard.press("Backspace");
    await page.keyboard.type(goal, { delay: 3 });
    await until("typing", "s.done && s.races === 1 && s.best > 0");
    await leave();
    return true;
  });
  await check("Word search: every word can be found by dragging", async () => {
    await start("wordsearch", "search");
    const { grid, words } = await hook("search", "puzzle");
    if (!words.every(({ word, cells }) => cells.map(([x, y]) => grid[y][x]).join("") === word)) return "a word is not in the grid";
    for (const { cells } of words) {
      const at = async ([x, y]) => { const box = await page.locator(`.play-grid [data-x="${x}"][data-y="${y}"]`).boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
      await page.mouse.move(...await at(cells[0]));
      await page.mouse.down();
      await page.mouse.move(...await at(cells.at(-1)), { steps: 2 });
      await page.mouse.up();
    }
    const found = await page.evaluate(() => document.querySelector(".overlay").search.found());
    await page.waitForSelector(".play-confetti");
    await leave();
    return found === words.length || `${found} of ${words.length}`;
  });
  await check("Guess the word: a wrong and a right guess", async () => {
    await start("guess");
    const word = await hook("guess", "word");
    await page.keyboard.type("z".repeat(word.length));
    await page.keyboard.press("Enter");
    await page.keyboard.type(word);
    await page.keyboard.press("Enter");
    await until("guess", "s.done && s.won === 1 && s.row === 2");
    await leave();
    return true;
  });
  await check("Shredder: shreds the page and puts it together", async () => {
    await start("shred", "shredder");
    await page.getByRole("button", { name: "Shred it" }).click();
    await until("shredder", "s.through === 1 && s.free === 34");
    await page.getByRole("button", { name: "Put it together again" }).click();
    await until("shredder", "s.through === 0 && !s.running && s.free === 0");
    await leave();
    return true;
  });
  await check("Page melody plays and pauses", async () => {
    await start("melody");
    await until("melody", "s.playing && s.notes > 50 && s.at > 1");
    await page.getByRole("button", { name: "Pause" }).click();
    await until("melody", "!s.playing");
    await leave();
    return true;
  });
  await check("Document DNA saves a picture", async () => {
    await run("dna");
    const button = page.getByRole("button", { name: "Save as a picture" });
    const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
    await leave();
    return /\.png$/.test(download.suggestedFilename()) || download.suggestedFilename();
  });
  await check("Looks: each one goes on and off and lets clicks through", async () => {
    for (const id of ["crt", "matrix", "vhs", "blueprint", "rainbow", "oldbook", "snow"]) {
      await run(`look-${id}`);
      await page.waitForSelector(".play-look", { state: "attached" });
      await wait(60);
      if (!(await page.evaluate(() => { const box = document.getElementById("stage").getBoundingClientRect(); return !document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2).closest(".play-look"); }))) return `${id} catches the clicks`;
      await run(`look-${id}`);
      await page.waitForFunction(() => !document.querySelector(".play-look"));
    }
    return true;
  });
  await check("Sounds: the mixer starts and stops them", async () => {
    await page.keyboard.press("Alt+m");
    for (const name of ["Lo-fi music", "Rain"]) await page.locator(".play-mixer").getByRole("checkbox", { name }).check();
    const status = () => page.evaluate(() => [...document.querySelectorAll("*")].some((node) => !node.children.length && node.textContent === "Lo-fi music, Rain"));
    if (!(await status())) return "the status bar does not name the sounds";
    await page.getByRole("button", { name: "Stop all sounds" }).click();
    if (await status()) return "the status bar still names the sounds";
    await page.keyboard.press("Escape");
    return (await page.locator(".play-mixer").count()) === 0 || "the mixer stayed open";
  });
  await check("Bookworm: eats a word, reads a page, takes a name, hides", async () => {
    const worm = page.locator(".play-worm"), about = async () => { await run("worm-about"); const text = await page.locator("dialog[open], [role=dialog], [role=alertdialog]").last().textContent(); return text; };
    await worm.waitFor();
    await run("worm-feed");
    await page.waitForSelector(".play-bite", { state: "attached" });
    await page.waitForFunction(() => !document.querySelector(".play-bite"));
    await wait(200);
    const text = await about();
    if (!/eaten 1 word\b/.test(text) || !/read [1-9]/.test(text)) return text;
    await page.getByRole("button", { name: "Rename", exact: true }).click();
    await page.getByLabel("Name", { exact: true }).fill("Bernard");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".play-worm").title.startsWith("Bernard"));
    await run("worm");
    await worm.waitFor({ state: "detached" });
    return true;
  });
  await check("Surprise me and the secret keys", async () => {
    await run("surprise");
    await wait(500);
    await page.keyboard.press("Escape");
    for (const key of ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"]) await page.keyboard.press(key);
    await page.waitForSelector(".play-confetti", { state: "attached" });
    await wait(300);
    return true;
  });
  await check("Closed games draw nothing any more", async () => {
    await page.waitForFunction(() => !document.querySelector(".play-confetti"), null, { timeout: 12000 });
    await wait(400);
    const count = await page.evaluate(async () => { let n = 0; const old = window.requestAnimationFrame; window.requestAnimationFrame = (fn) => { n++; return old(fn); }; await new Promise((done) => setTimeout(done, 700)); window.requestAnimationFrame = old; return n; });
    return count === 0 || `${count} frames asked for`;
  });
  await check("With reduced motion the games open and close", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [id, name] of [["book"], ["gravity"], ["shred", "shredder"]]) { await start(id, name); await wait(250); await leave(); }
    await page.emulateMedia({ reducedMotion: null });
    return true;
  });
  await check("Every sound is heard, is not too loud and has no gaps", async () => {
    const { outputFiles } = await build({ stdin: { contents: 'export * from "./sound.js"; export { compose } from "./melody.js";', resolveDir: "src/features/play" }, bundle: true, write: false, format: "iife", globalName: "sounds", plugins: [{ name: "core", setup(b) { b.onResolve({ filter: /core\/api\.js$/ }, () => ({ path: "core", namespace: "empty" })); b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "module.exports = { prefs: { get: (key, value) => value } }" })); } }] });
    const blank = await context.newPage();
    await blank.evaluate(`${outputFiles[0].text}; window.sounds = sounds; 0`);
    const wrong = await blank.evaluate(async () => {
      const out = [], judge = (name, buffer) => { let peak = 0, sum = 0; const data = buffer.getChannelData(0); for (const x of data) { if (!Number.isFinite(x)) return out.push(`${name} is broken`); peak = Math.max(peak, Math.abs(x)); sum += x * x; } const level = Math.sqrt(sum / data.length); if (peak > 1.2 || level < 0.003) out.push(`${name}: peak ${peak.toFixed(2)}, level ${level.toFixed(4)}`); };
      const ctx = new OfflineAudioContext(1, 22050 * 24, 22050);
      for (const [name] of sounds.NOISES) judge(name, sounds.makeNoise(ctx, name));
      const song = sounds.makeSong("The harbour report");
      let at = 0;
      for (let bar = 0; at < 24; bar++) { sounds.playBar(ctx, ctx.destination, at, song, bar); at += song.beat * 4; }
      judge("music", await ctx.startRendering());
      const { notes } = sounds.compose("Orchard letter captain island. Market, river thunder! ".repeat(60));
      if (!notes.every(({ pitch, at: t, chord }) => pitch > 40 && pitch < 110 && Number.isFinite(t) && (!chord || chord.every(Number.isFinite)))) out.push("the melody has a wrong note");
      return out;
    });
    await blank.close();
    return !wrong.length || wrong;
  });
} catch (error) { failed++; console.log(`FAIL ${String(error).split("\n")[0]}`); } finally { await close(); }
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);
