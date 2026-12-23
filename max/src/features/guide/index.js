/* Helps the person find and enjoy everything: a browser of all features, a short tour, a sample PDF, tips and news. */
import "./style.css";
import { addIcons, app, command, idle, on, prefs, setting } from "../../core/api.js";
import { startCounting } from "./used.js";

addIcons({
  "guide-compass": ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0", "!m15.500 8.500-2.200 4.800-4.800 2.200 2.200-4.800z"],
  "guide-new": ["M12 3.500v4M12 16.500v4M3.500 12h4M16.500 12h4M6 6l2.500 2.500M15.500 15.500 18 18M18 6l-2.500 2.500M8.500 15.500 6 18"],
  "guide-flag": ["M6 20.500v-16M6 5h12l-3 4 3 4H6"], "guide-sample": ["M6 3.500h8l4 4v13H6zM14 3.500v4h4M9 12h6M9 15.500h4"], "guide-news": ["M4 9.500v5h3l7 4v-13l-7 4zM17 9.500a3.500 3.500 0 0 1 0 5"],
  "guide-pin": ["M9 4h6l-1 6 3 3v1.500H7V13l3-3zM12 14.500v6"],
});
const browse = () => import("./browse.js"), tour = () => import("./tour.js"), tips = () => import("./tips.js");
export const VERSION = "1.0.0";

export default {
  setup() {
    command(...[
      { id: "guide-browse", title: "Everything it can do", icon: "guide-compass", keys: "F1", keywords: "help features list all commands discover guide manual", run: async () => (await browse()).open() },
      { id: "guide-new", title: "Show me something new", icon: "guide-new", keywords: "discover untried suggestion help", run: async () => (await browse()).open({ surprise: true }) },
      { id: "guide-tour", title: "Take the tour", icon: "guide-flag", keywords: "welcome introduction start help", run: async () => (await tour()).startTour() },
      { id: "guide-sample", title: "Open the sample PDF", icon: "guide-sample", keywords: "example demo test practice help", run: async () => (await import("./sample.js")).openSample() },
      { id: "guide-news", title: "What’s new", icon: "guide-news", keywords: "version changes release about help", run: async () => (await import("./news.js")).showNews(VERSION) },
    ].map((item) => ({ group: "Help", when: "always", ...item })));
    setting({ key: "guide-tips", group: "Help", label: "Show a small tip at the bottom of the window", type: "checkbox", value: true, change: async () => (await tips()).refresh() });
    startCounting();

    on("ready", async () => {
      const before = prefs.get("guide-version", null);
      if (before !== VERSION) prefs.set("guide-version", VERSION);
      await idle();
      (await tips()).refresh();
      if (before && before !== VERSION) (await import("./news.js")).tellNews(VERSION);
      // The invitation comes once, the first time the empty library is on the screen.
      const invite = async () => { if (app.tab || prefs.get("guide-invited", false)) return; off(); (await tour()).invite(); };
      const off = on("tab-change", invite);
      invite();
    });
  },
};
