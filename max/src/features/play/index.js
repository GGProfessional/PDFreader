/* Play: games, sounds, looks and other things that a PDF reader does not need. Everything is loaded when it is first used. */
import "./style.css";
import { addIcons, app, command, on, openMenu, prefs, setting, $ } from "../../core/api.js";

addIcons({
  "play-book": ["M12 6.500C9.500 4.500 6 4.500 3.500 5.500v13c2.500-1 6-1 8.500 1 2.500-2 6-2 8.500-1v-13C18 4.500 14.500 4.500 12 6.500zM12 6.500v13", "M15 9.500c1-.300 2-.400 3-.200"],
  "play-galaxy": ["M12 12c0-2 3-2 3 .500 0 3.500-6.500 3.500-6.500-.800C8.500 7 17 6.500 18 12.500c.500 4-3 6.500-6.500 6.500M12 12c0 2-3 2-3-.500M5.500 8.500C6.500 6 9 4.800 11.500 5", "!M4 16.500a1 1 0 1 0 2 0a1 1 0 1 0-2 0M18.500 5.500a1 1 0 1 0 2 0a1 1 0 1 0-2 0"],
  "play-bricks": ["M4 5h5v3H4zM10.500 5h9v3h-9zM4 9.500h8v3H4zM14 9.500h5.500v3H14zM8 20h8", "!M11 16a1.300 1.300 0 1 0 2.600 0a1.300 1.300 0 1 0-2.600 0"],
  "play-gravity": ["M12 3.500v9M8.500 9.500l3.500 3.500 3.500-3.500M4 20.500h16M5 17l3 .500M10.500 17.500l4-1M17 17.500h2.500"],
  "play-typing": ["M3 8h18v10H3zM6.500 11.500h.01M10 11.500h.01M14 11.500h.01M17.500 11.500h.01M8 15h8", "M14 4.500h5M11 4.500h.01"],
  "play-search": ["M4 4h11v11H4zM7.700 4v11M11.300 4v11M4 7.700h11M4 11.300h11", "M14.500 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0M19.700 19.200 21.500 21"],
  "play-guess": ["M3.500 8.500h5v5h-5zM9.500 8.500h5v5h-5zM15.500 8.500h5v5h-5zM5 18.500h14", "!M10.500 9.500h3v3h-3z"],
  "play-worm": ["M4 17.500c0-3 4-3 4 0s4 3 4 0 0-9 4-9 4 4 2 5.500", "!M16.300 10.700a.900.900 0 1 0 1.800 0a.900.900 0 1 0-1.800 0"],
  "play-look": ["M3 12c4-7 14-7 18 0-4 7-14 7-18 0zM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0"],
  "play-sound": ["M4 10v4h3l4.500 3.500v-11L7 10zM14.500 9.500c1.300 1.500 1.300 3.500 0 5M17 7c2.700 3 2.700 7 0 10"],
  "play-shred": ["M6 11V4h12v7M3.500 11h17v3h-17zM7 14v6M10.300 14v4M13.700 14v6.500M17 14v5"],
  "play-dna": ["M8 3.500c0 5 8 5 8 10 0 3-3 4-8 7M16 3.500c0 5-8 5-8 10 0 3 3 4 8 7M9 6h6M9 17.500h6M10 9.700h4"],
  "play-melody": ["M9 17.500V6l10-2v11.500M4.500 17.500a2.300 2 0 1 0 4.500 0a2.300 2 0 1 0-4.500 0M14.500 15.500a2.300 2 0 1 0 4.500 0a2.300 2 0 1 0-4.500 0"],
  "play-dice": ["M5 5h14v14H5z", "!M8 9a1 1 0 1 0 2 0a1 1 0 1 0-2 0M14 9a1 1 0 1 0 2 0a1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M8 15a1 1 0 1 0 2 0a1 1 0 1 0-2 0M14 15a1 1 0 1 0 2 0a1 1 0 1 0-2 0"],
  "play-confetti": ["M4 20 8.500 8.500l7 7zM13 7c0-2 2-1.500 2-3.500M17 11c1.500-1 2.500.500 4-.500M16.500 7.500l2-2", "!M10 4a1 1 0 1 0 2 0a1 1 0 1 0-2 0M19 15a1 1 0 1 0 2 0a1 1 0 1 0-2 0"],
});

const LOOKS = [["crt", "Old television"], ["matrix", "Falling code"], ["vhs", "Video tape"], ["blueprint", "Blueprint"], ["rainbow", "Rainbow ink"], ["oldbook", "Old book"], ["snow", "Snow"]];
let look = null;
async function setLook(id) {
  const { showLook } = await import("./looks.js");
  look = look === id ? null : id;
  showLook(look);
}
let opening = null; // the game that gets ready: { id, ready }
/** A second click while a game gets ready does not open it twice. Another game waits for it. */
const once = (id, run) => async (from) => {
  while (opening && opening.id !== id) await opening.ready;
  if (opening) return;
  const job = run(from), mine = opening = { id, ready: job.catch(() => {}) };
  try { await job; } finally { if (opening === mine) opening = null; }
};
const game = (id, title, label, icon, order, keywords, run) => ({ id: `play-${id}`, title, label, icon, order, keywords, group: "Play", ribbon: "play", run });
const big = (...args) => { const made = game(...args); return { ...made, run: once(made.id, made.run) }; };

export default {
  setup() {
    command(
      big("book", "Read as a 3D book", "3D book", "play-book", 1, "flip pages turn leaf", async () => (await import("./book.js")).open()),
      big("galaxy", "Fly through all pages", "Page galaxy", "play-galaxy", 2, "3d space sphere tunnel wall overview stars", async () => (await import("./galaxy.js")).open()),
      big("bricks", "Brick breaker with this page", "Brick breaker", "play-bricks", 3, "game breakout arkanoid ball words", async () => (await import("./breaker.js")).open()),
      big("gravity", "Let the words fall off the page", "Gravity", "play-gravity", 4, "physics letters drop throw", async () => (await import("./gravity.js")).open()),
      big("typing", "Typing race", "Typing race", "play-typing", 5, "speed keyboard wpm game", async () => (await import("./typing.js")).open()),
      big("wordsearch", "Word search puzzle", "Word search", "play-search", 6, "game letters grid", async () => (await import("./wordsearch.js")).open()),
      big("guess", "Guess the word", "Guess the word", "play-guess", 7, "game letters five tries", async () => (await import("./guess.js")).open()),
      { ...game("looks", "Change how the pages look, for fun", "Looks", "play-look", 8, "effects filter crt matrix vhs blueprint rainbow snow", (from) => {
        openMenu(from instanceof Element ? from : $("palette-open"), [...LOOKS.map(([id, name]) => [name, () => setLook(id), "", look === id]), null, ["Normal", () => setLook(look), "", !look]]);
      }), checked: () => !!look },
      ...LOOKS.map(([id, name]) => ({ id: `play-look-${id}`, title: `Look: ${name}`, group: "Play", icon: "play-look", keywords: "effect fun", checked: () => look === id, run: () => setLook(id) })),
      { ...game("sounds", "Background sounds and music", "Sounds", "play-sound", 9, "rain noise fire waves wind crickets lofi music relax focus ambient", async () => (await import("./mixer.js")).toggle()), when: "always", keys: "Alt+M", checked: () => !!document.querySelector(".play-mixer") },
      big("melody", "Hear this page as a melody", "Page melody", "play-melody", 10, "music sound notes song", async () => (await import("./melody.js")).open()),
      big("dna", "Document DNA picture", "Document DNA", "play-dna", 11, "art generative poster image unique", async () => (await import("./dna.js")).open()),
      big("shred", "Shred this page (only for show)", "Shredder", "play-shred", 12, "destroy paper strips", async () => (await import("./shredder.js")).open()),
      game("surprise", "Surprise me", "Surprise me", "play-dice", 13, "random page quote luck", async () => (await import("./surprise.js")).open()),
      { ...game("worm", "Bookworm on or off", "Bookworm", "play-worm", 14, "pet animal friend", async () => { prefs.set("play-worm", !prefs.get("play-worm", true)); (await import("./worm.js")).start(); }), checked: () => prefs.get("play-worm", true) },
      { ...game("worm-feed", "Feed the bookworm", undefined, "play-worm", 15, "pet word eat", async () => (await import("./worm.js")).feed()), ribbon: undefined, when: () => !!app.tab && prefs.get("play-worm", true) },
      { ...game("worm-about", "About your bookworm", undefined, "play-worm", 16, "pet name rename level", async () => (await import("./worm.js")).about()), ribbon: undefined },
      { ...game("confetti", "Throw confetti", "Confetti", "play-confetti", 17, "party celebrate", async () => (await import("./confetti.js")).confetti()), when: "always" },
    );
    setting(
      { key: "play-worm", group: "Play", label: "Show the bookworm", type: "checkbox", value: true, hint: "A small pet at the bottom of the page. It grows with every page you read.", change: async () => (await import("./worm.js")).start() },
      { key: "play-turn", group: "Play", label: "Sound when a page turns", type: "checkbox", value: false },
      { key: "play-game-sound", group: "Play", label: "Sounds in games", type: "checkbox", value: true },
    );
    on("celebrate", async (data) => (await import("./confetti.js")).confetti(data?.text));
    let last = 0, moved = 0;
    for (const name of ["tab-change", "doc-ready"]) on(name, () => { moved = Date.now(); });
    on("page-change", async ({ tab }) => {
      if (!prefs.get("play-turn", false) || document.hidden || tab !== app.tab || Date.now() - last < 150 || Date.now() - moved < 400) return; // opening a file is not a page turn
      last = Date.now();
      (await import("./sound.js")).pageTurn();
    });
    let worm = false;
    on("doc-ready", () => { if (!worm && prefs.get("play-worm", true)) { worm = true; setTimeout(async () => (await import("./worm.js")).start(), 1200); } });

    // An old secret: up, up, down, down, left, right, left, right, B, A
    const SECRET = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
    let at = 0;
    addEventListener("keydown", async (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.target.closest?.("input, textarea, select, [contenteditable=true]")) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      at = key === SECRET[at] ? at + 1 : key === SECRET[0] ? (at === 2 ? 2 : 1) : 0;
      if (at >= 9) { e.preventDefault(); e.stopImmediatePropagation(); } // the B and the A belong to the secret
      if (at === SECRET.length) { at = 0; (await import("./confetti.js")).secret(); }
    }, true);
    on("tab-change", ({ tab }) => { if (tab && look === "matrix") import("./looks.js").then((m) => m.showLook(look)); });
  },
};
