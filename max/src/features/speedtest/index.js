/* Measures how fast the app is on this computer, and a small live display in the status bar. */
import "./style.css";
import { addIcons, command, emit, prefs, setting } from "../../core/api.js";

const KEY = "speedtest-monitor";
const monitor = async (on) => (await import("./monitor.js")).monitor(on);
export default {
  setup() {
    addIcons({ "speedtest-dial": ["M4.500 17.500a8.500 8.500 0 1 1 15 0M12 13.500l4-5M12 13.500h.01M6.500 12.500h.01M8.500 8.500h.01M17.500 12.500h.01"], "speedtest-pulse": ["M3 12.500h4l2.500-6 4.500 11 2.500-5H21"] });
    setting({ key: KEY, group: "App", label: "Show speed in the status bar", type: "checkbox", value: false, hint: "Frames a second, memory and the time of the last search.", change: monitor });
    command(
      { id: "speedtest", title: "See how fast it is", label: "Speed test", group: "App", icon: "speedtest-dial", ribbon: "play", order: 80, keywords: "speed test benchmark performance measure quick", run: async () => (await import("./screen.js")).openSpeedTest() },
      { id: "speedtest-monitor", title: "Show speed in the status bar", group: "App", icon: "speedtest-pulse", when: "always", keywords: "fps frames memory monitor performance", checked: () => prefs.get(KEY, false), run: () => { const on = !prefs.get(KEY, false); prefs.set(KEY, on); emit("state-change"); return monitor(on); } },
    );
    if (prefs.get(KEY, false)) monitor(true);
  },
};
