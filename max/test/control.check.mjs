// Checks the ways to control the reader in a browser. Usage: node test/control.check.mjs [--dir dist] [--port 5419] [--files /tmp/fx] [--shots folder]
import { browse } from "./browser.mjs";

const arg = (name, value) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? value : process.argv[at + 1]; };
const { page, open, errors, close } = await browse({ dir: arg("dir", "dist"), port: Number(arg("port", 5419)) });
const files = arg("files", "/tmp/fx"), shots = arg("shots", "");
let failed = 0, seen = 0;
const need = (what, message) => { if (!what) throw new Error(message ?? "not as expected"); };
const equal = (a, b) => need(JSON.stringify(a) === JSON.stringify(b), `${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
async function check(name, fn) {
  let problem = "";
  try { await fn(); } catch (error) { problem = String(error).split("\n")[0]; }
  if (errors.length > seen) { problem += ` page errors: ${errors.slice(seen).join(" | ")}`; seen = errors.length; }
  if (problem) { failed++; await page.mouse.up({ button: "right" }).catch(() => {}); await page.keyboard.press("Escape").catch(() => {}); }
  console.log(`${problem ? "FAIL" : "ok  "} ${name}${problem && `: ${problem}`}`);
}
const until = (fn, value) => page.waitForFunction(fn, value, { timeout: 5000 });
const wait = (ms) => page.waitForTimeout(ms);
const pref = (key, value) => page.evaluate(([k, v]) => folio.prefs.set(k, v), [key, value]);
const at = () => page.evaluate(() => ({ page: folio.app.view.page, top: folio.app.view.box.scrollTop, scale: folio.app.view.viewer.currentScale }));
const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const go = async (n) => { await page.evaluate((k) => folio.app.view.goTo(k), n); await until((k) => folio.app.view.page === k && folio.app.view.pageView(k).div.querySelector(".textLayer span"), n); await wait(150); };
const commandsRun = () => page.evaluate(() => { const list = window.ran; window.ran = []; return list; });
const X = 700, Y = 480;
async function rightDrag(...points) { await page.mouse.move(X, Y); await page.mouse.down({ button: "right" }); let [x, y] = [X, Y]; for (const [dx, dy] of points) { x += dx; y += dy; await page.mouse.move(x, y, { steps: 8 }); } }
const rightUp = () => page.mouse.up({ button: "right" });

try {
  await open(`${files}/report-12.pdf`);
  await page.evaluate(() => { window.ran = []; folio.on("command", (item) => window.ran.push(item.id)); });
  await wait(300);
  await check("no shortcut is used twice", async () => {
    const twice = await page.evaluate(() => { const map = {}; for (const item of folio.commands()) for (const key of folio.keysOf(item)) (map[key.toUpperCase()] ??= []).push(item.id); return Object.entries(map).filter(([, ids]) => ids.length > 1 && ids.some((id) => id.startsWith("control-"))); });
    equal(twice, []);
  });

  await check("right click opens the page menu; it copies text and selects it", async () => {
    await page.mouse.click(X, Y, { button: "right" });
    await until(() => !document.getElementById("menu").hidden);
    await shot("menu");
    const items = await page.evaluate(() => [...document.querySelectorAll("#menu button span")].map((node) => node.textContent));
    for (const text of ["Highlight text", "Copy the text of this page", "Bookmark this page", "Rotate", "Tool wheel"]) need(items.includes(text), `${text} is missing in ${items}`);
    await page.locator("#menu button", { hasText: "Copy the text of this page" }).click();
    await until(async () => (await navigator.clipboard.readText()).length > 100);
    await page.mouse.click(X, Y, { button: "right" });
    await page.locator("#menu button", { hasText: "Select the text" }).click();
    need((await page.evaluate(() => folio.currentSelection()?.text.length)) > 100);
  });
  await check("with selected text there is no second menu", async () => {
    const prevented = await page.evaluate(() => { const span = document.querySelector(".textLayer span"); const e = new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "mouse", button: 2 }); span.dispatchEvent(e); return e.defaultPrevented; });
    equal([prevented, await page.evaluate(() => document.getElementById("menu").hidden)], [false, true]);
    await page.evaluate(() => folio.clearSelection());
  });

  await check("a quick flick runs a tool of the wheel", async () => {
    const before = await at();
    await commandsRun();
    await rightDrag([0, -60]);
    await until(() => document.querySelector(".control-wheel path.on"));
    await rightUp();
    equal(await commandsRun(), ["zoom-in"]);
    need((await at()).scale > before.scale, "the zoom did not change");
    equal(await page.evaluate(() => [document.querySelectorAll(".control-wheel").length, document.getElementById("menu").hidden]), [0, true]);
    await rightDrag([0, 60]);
    await rightUp();
    equal(await commandsRun(), ["zoom-out"]);
  });
  await check("holding still opens the wheel, which stays for a click; back in the middle cancels", async () => {
    await rightDrag();
    await until(() => document.querySelector(".control-wheel"));
    await rightUp();
    await wait(500);
    await page.mouse.move(X - 90, Y - 90, { steps: 4 });
    await shot("wheel");
    equal(await page.evaluate(() => document.querySelector(".control-hub span").textContent), "Bookmark");
    await page.mouse.click(X - 90, Y - 90);
    await until(() => folio.app.doc.saved.marks.length === 1);
    await rightDrag([80, 0], [-80, 0]);
    await rightUp();
    equal([await page.evaluate(() => !!document.querySelector(".control-wheel")), await commandsRun()], [false, ["bookmark"]]);
  });
  await check("Q opens the wheel; keys, arrows and Esc work; near an edge it stays in the window", async () => {
    await page.mouse.move(1300, 300);
    await page.keyboard.press("q");
    await until(() => document.querySelector(".control-wheel"));
    const box = await page.locator(".control-wheel").boundingBox();
    need(box.x + box.width <= 1360);
    await page.keyboard.press("Escape");
    await until(() => !document.querySelector(".control-wheel"));
    await commandsRun();
    await page.keyboard.press("q");
    await until(() => document.querySelector(".control-wheel"));
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await until(() => !document.querySelector(".control-wheel"));
    await page.keyboard.press("q");
    await until(() => document.querySelector(".control-wheel"));
    await page.keyboard.press("5");
    equal(await commandsRun(), ["control-wheel", "markup-highlight", "control-wheel", "zoom-out"]);
    await page.keyboard.press("Escape");
  });
  await check("the order of events on Windows, where the menu event comes after the button went up", async () => {
    const play = (...steps) => page.evaluate((list) => {
      const node = document.querySelector(".textLayer span");
      for (const [type, x, y] of list) node.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "mouse", isPrimary: true, pointerId: 1, button: type === "pointermove" ? -1 : 2, buttons: type === "pointerdown" || type === "pointermove" ? 2 : 0, clientX: x, clientY: y }));
      const open = !document.getElementById("menu").hidden;
      folio.closeMenu();
      return open;
    }, steps);
    await wait(300);
    equal(await play(["pointerdown", X, Y], ["pointerup", X, Y], ["contextmenu", X, Y]), true);
    await commandsRun();
    equal(await play(["pointerdown", X, Y], ["pointermove", X, Y - 60], ["pointerup", X, Y - 60], ["contextmenu", X, Y - 60]), false);
    equal(await commandsRun(), ["zoom-in"]);
  });
  await check("the slots of the wheel can be changed and reset", async () => {
    await page.evaluate(() => { folio.runCommand("control-wheel-edit"); });
    await page.locator(".control-edit select").nth(3).selectOption("fit-width");
    await shot("wheel-edit");
    equal(await page.evaluate(() => folio.prefs.get("control-wheel-slots")[2]), "fit-width");
    await page.locator(".control-edit footer button", { hasText: "Done" }).click();
    await commandsRun();
    await rightDrag([60, 0]);
    await rightUp();
    equal(await commandsRun(), ["fit-width"]);
    await pref("control-wheel-slots", [5, null, "no-such-command"]); // damaged values
    await page.keyboard.press("q");
    await until(() => document.querySelectorAll(".control-slot").length === 8);
    await page.keyboard.press("Escape");
    await pref("control-wheel-slots", null);
  });

  await check("mouse gestures: a stroke, an L shape, Esc, and off", async () => {
    await pref("control-right", "gestures");
    await go(6);
    await commandsRun();
    await rightDrag([-120, 0]);
    await until(() => /Back/.test(document.querySelector(".control-gesture-name")?.textContent));
    await rightUp();
    equal(await commandsRun(), ["go-back"]);
    await open(`${files}/mixed.pdf`);
    await wait(200);
    await commandsRun();
    await rightDrag([0, 110], [130, 0]);
    await shot("gesture");
    await rightUp();
    await until(() => folio.app.tabs.length === 1);
    equal(await commandsRun(), ["close-tab"]);
    await rightDrag([0, 110], [130, 0]);
    await page.keyboard.press("Escape");
    await rightUp();
    equal(await commandsRun(), []);
    equal(await page.evaluate(() => document.getElementById("menu").hidden), true);
    await pref("control-right", "off");
    await rightDrag([-120, 0]);
    equal(await page.evaluate(() => !!document.querySelector(".control-gesture, .control-wheel")), false);
    await rightUp();
    await page.keyboard.press("Escape");
    await pref("control-right", "wheel");
  });

  await check("hand tool drags the page and lets it glide", async () => {
    await go(4);
    await page.keyboard.press("Shift+H");
    const before = (await at()).top;
    await page.mouse.move(X, 600);
    await page.mouse.down();
    await page.mouse.move(X, 400, { steps: 10 });
    const dragged = (await at()).top - before;
    need(Math.abs(dragged - 200) < 3, `moved ${dragged}`);
    await page.mouse.up();
    await wait(700);
    need((await at()).top - before > dragged + 5, "no momentum");
    equal(await page.evaluate(() => getSelection().toString()), "");
    await page.keyboard.press("Escape");
  });
  await check("middle button and Space drag only when they are turned on; Space alone still scrolls", async () => {
    const drag = async (button) => { const from = (await at()).top; await page.mouse.move(X, 600); await page.mouse.down({ button }); await page.mouse.move(X, 500, { steps: 5 }); const moved = (await at()).top - from; await wait(120); await page.mouse.up({ button }); return Math.round(moved); };
    await go(5);
    equal(await drag("middle"), 0);
    await pref("control-middle", "drag");
    need(Math.abs(await drag("middle") - 100) < 3);
    await pref("control-middle", "browser");
    await pref("control-space", true);
    await page.keyboard.down("Space");
    need(Math.abs(await drag("left") - 100) < 3);
    await commandsRun();
    await page.keyboard.up("Space");
    equal(await commandsRun(), []);
    await page.keyboard.press("Space");
    equal(await commandsRun(), ["scroll-down"]);
    await pref("control-space", false);
    await wait(500);
  });

  await check("Vim keys: j, gg, G, counts, marks, search", async () => {
    await go(3);
    await commandsRun();
    await page.keyboard.press("j");
    equal([await commandsRun(), await page.evaluate(() => document.getElementById("status-control-vim")?.textContent ?? "")], [[], ""]);
    await pref("control-vim", true);
    await until(() => document.getElementById("status-control-vim")?.textContent === "Vim");
    const { top } = await at();
    await page.keyboard.press("j");
    await wait(500);
    const one = (await at()).top - top;
    await page.keyboard.press("4");
    await page.keyboard.press("j");
    await wait(600);
    need(one > 40 && Math.abs((await at()).top - top - one * 5) < 6, `one step is ${one}, five are ${(await at()).top - top}`);
    await page.keyboard.press("Shift+G");
    await until(() => folio.app.view.page === 12);
    await page.keyboard.type("gg");
    await until(() => folio.app.view.page === 1);
    await page.keyboard.type("7");
    equal(await page.evaluate(() => document.getElementById("status-control-vim").textContent), "Vim · 7");
    await page.keyboard.press("Shift+G");
    await until(() => folio.app.view.page === 7);
    await wait(300);
    await page.keyboard.type("ma");
    await page.keyboard.type("2gg");
    await until(() => folio.app.view.page === 2);
    await page.keyboard.type("'a");
    await until(() => folio.app.view.page === 7);
    await page.keyboard.press("/");
    await page.keyboard.type("the");
    await until(() => folio.found.hits.length > 3);
    await page.keyboard.press("Enter");
    const hit = await page.evaluate(() => folio.found.at), hits = await page.evaluate(() => folio.found.hits.length);
    await page.keyboard.press("n");
    await page.keyboard.press("n");
    await page.keyboard.press("Shift+N");
    equal(await page.evaluate(() => folio.found.at), (hit + 1) % hits);
    await page.keyboard.press("Escape");
    await pref("control-vim", false);
    equal(await page.evaluate(() => document.getElementById("status-control-vim").textContent), "");
  });
  await check("two-key shortcuts, with the first key alone still working", async () => {
    await pref("control-chords-on", true);
    await go(5);
    await commandsRun();
    await page.keyboard.press("g");
    await until(() => document.querySelector(".control-hint"));
    await shot("chord");
    await page.keyboard.press("t");
    await until(() => folio.app.view.page === 1);
    await page.keyboard.press("g");
    await until(() => document.activeElement?.id === "page-input");
    equal(await commandsRun(), ["page-first", "page-go"]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("5");
    equal(await page.evaluate(() => document.getElementById("page-input").value), "5");
    await page.keyboard.press("Enter");
    await until(() => folio.app.view.page === 5);
    await page.evaluate(() => { folio.runCommand("control-chords-edit"); });
    await page.locator(".control-edit .button").click();
    await page.keyboard.press("j");
    await page.keyboard.press("Tab");
    await page.keyboard.press("k");
    await page.locator(".control-edit .keys select").last().selectOption("fit-page");
    await shot("chords-edit");
    await page.locator(".control-edit footer .primary").click();
    await commandsRun();
    await page.keyboard.type("jk");
    equal(await commandsRun(), ["fit-page"]);
    await pref("control-chords-on", false);
    await pref("control-chords", null);
  });

  await check("text cursor: moves by letters, words and lines, and selects", async () => {
    await page.evaluate(() => folio.app.view.setZoom("page-width"));
    await go(2);
    await page.keyboard.press("F7");
    await until(() => document.querySelector(".control-caret")?.hidden === false);
    const place = () => page.locator(".control-caret").boundingBox();
    const start = await place();
    await page.keyboard.press("ArrowRight");
    const right = await place();
    need(right.x > start.x && Math.abs(right.y - start.y) < 3, "right");
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await wait(60);
    need((await place()).y > start.y + 5, "down");
    await page.keyboard.press("ArrowUp");
    await wait(60);
    need(Math.abs((await place()).y - start.y) < 3, "up");
    await page.keyboard.press("Control+Shift+ArrowRight");
    await wait(60);
    const word = await page.evaluate(() => getSelection().toString());
    need(/^\S+\s*$/.test(word), `selected “${word}”`);
    await page.keyboard.press("Shift+End");
    await wait(60);
    need((await page.evaluate(() => getSelection().toString())).length > word.length, "to the end of the line");
    await page.keyboard.press("Shift+ArrowDown");
    await until(() => !document.getElementById("pop").hidden);
    await shot("caret");
    await page.keyboard.press("h");
    await until(() => folio.app.doc.saved.annotations.length > 0);
    await page.keyboard.press("Control+End");
    await wait(100);
    await page.keyboard.press("ArrowRight");
    await until(() => folio.app.view.page === 3);
    await wait(200);
    await page.keyboard.press("F7");
    await until(() => document.querySelector(".control-caret").hidden);
  });

  await check("gliding wheel and page magnet", async () => {
    await page.evaluate(() => folio.app.view.setZoom("page-width"));
    await go(4);
    await pref("control-smooth", 6);
    await wait(200);
    await page.mouse.move(X, Y);
    const from = (await at()).top;
    await page.mouse.wheel(0, 300);
    await wait(80);
    const soon = (await at()).top - from;
    await wait(1500);
    const all = (await at()).top - from;
    need(soon > 5 && soon < 200 && Math.abs(all - 300) < 4, `${soon}, then ${all}`);
    await pref("control-smooth", 0);
    await pref("control-magnet", "gentle");
    await wait(200);
    await go(6);
    const flush = (await at()).top;
    await page.mouse.wheel(0, 60);
    await wait(1200);
    need(Math.abs((await at()).top - flush) < 14, `stopped ${(await at()).top - flush} from the page`);
    await page.mouse.wheel(0, 300);
    await wait(900);
    need(Math.abs((await at()).top - flush - 300) < 3, "far away it must stay");
    await pref("control-magnet", "off");
  });

  await check("game controller: scrolls, turns pages, zooms, opens the wheel, and stops when it is gone", async () => {
    await page.evaluate(() => {
      const button = () => ({ pressed: false, touched: false, value: 0 });
      window.pad = { index: 0, id: "Test pad (STANDARD GAMEPAD)", mapping: "standard", connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, button) };
      window.looks = 0;
      navigator.getGamepads = () => { window.looks++; return [window.pad]; };
      window.hold = (i, on) => { Object.assign(window.pad.buttons[i], { pressed: on, value: on ? 1 : 0 }); };
    });
    await wait(200);
    equal(await page.evaluate(() => window.looks), 0); // nothing is asked before a controller is there
    await go(4);
    await page.evaluate(() => dispatchEvent(new Event("gamepadconnected")));
    await until(() => window.looks > 5);
    const tap = async (i) => { await page.evaluate((k) => hold(k, true), i); await wait(90); await page.evaluate((k) => hold(k, false), i); await wait(90); };
    const from = await at();
    await page.evaluate(() => { pad.axes[1] = 1; });
    await wait(300);
    await page.evaluate(() => { pad.axes[1] = 0.05; });
    await wait(100);
    const down = await at();
    need(down.top > from.top + 100, `stick moved ${down.top - from.top}`);
    await wait(150);
    equal((await at()).top, down.top);
    await go(4);
    await tap(5);
    await until(() => folio.app.view.page === 5);
    await tap(4);
    await until(() => folio.app.view.page === 4);
    await page.evaluate(() => hold(7, true));
    await wait(350);
    await page.evaluate(() => hold(7, false));
    need((await at()).scale > from.scale * 1.05, "no zoom");
    await commandsRun();
    await page.evaluate(() => hold(2, true));
    await until(() => document.querySelector(".control-wheel"));
    await page.evaluate(() => { pad.axes[1] = 1; });
    await until(() => document.querySelector(".control-hub span").textContent === "Zoom out");
    await page.evaluate(() => { hold(2, false); });
    await until(() => !document.querySelector(".control-wheel"));
    await page.evaluate(() => { pad.axes[1] = 0; });
    equal(await commandsRun(), ["zoom-out"]);
    await tap(8);
    await until(() => document.querySelector(".control-pad-box"));
    await page.evaluate(() => { hold(0, true); pad.axes[2] = 1; });
    await until(() => document.querySelectorAll(".control-pad-part.on").length === 1);
    await shot("pad");
    await page.evaluate(() => { hold(0, false); pad.axes[2] = 0; });
    await page.locator(".control-row select").first().selectOption("page-last");
    await tap(1);
    await until(() => !document.querySelector(".control-pad-box"));
    await tap(0);
    await until(() => folio.app.view.page === 12);
    await page.evaluate(() => { pad.connected = false; });
    await wait(150);
    const looks = await page.evaluate(() => window.looks);
    await wait(200);
    equal(await page.evaluate(() => window.looks), looks);
  });
} finally { await close(); }
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("All control checks passed.");
