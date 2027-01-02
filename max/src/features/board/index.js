/* The board: an endless sheet for pages, clippings, quotes and thoughts from any PDF. */
import { activeTool, addIcons, app, command, selectionAction } from "../../core/api.js";
import "./style.css";

addIcons({
  board: ["M3.500 4.500h17v15h-17zM6.500 8h5v4h-5zM14 11h3.500v5H14zM11.500 10.500 14 13"], "board-clip": ["M7 3.500V17h13.500M3.500 7H17v13.500", "M10 10h4v4h-4z"],
  "board-select": ["m6 4 12 7.500-5.300 1.300-2.700 5z"], "board-hand": ["M8 12.500v-6a1.300 1.300 0 0 1 2.600 0v-1a1.300 1.300 0 0 1 2.600 0v1a1.300 1.300 0 0 1 2.600 0v1.500a1.300 1.300 0 0 1 2.600 0V14c0 4-2 6.500-5.500 6.500-3 0-4.300-1.500-5.700-4L4.900 13a1.300 1.300 0 0 1 2.200-1.400z"],
  "board-card": ["M4.500 4.500h15v10l-5 5h-10zM19.500 14.500h-5v5"], "board-arrow": ["M5 19 19 5M10.500 5H19v8.500"], "board-frame": ["M7 3.500v17M17 3.500v17M3.500 7h17M3.500 17h17"], "board-image": ["M4 5h16v14H4zM4 16l5-5 4 4 2.500-2.500L20 17M15 9h.01"],
  "board-play": ["M7 4.500 19 12 7 19.500z"], "board-arrange": ["M4 4h6.500v9H4zM4 16h6.500v4H4zM13.500 4H20v4h-6.500zM13.500 11H20v9h-6.500z"], "board-group": ["M5 5h9v9H5zM10 10h9v9h-9z"],
});
const collect = () => import("./collect.js");

export default {
  setup() {
    command(
      { id: "board", title: "Open the board", label: "Board", group: "Board", icon: "board", ribbon: "study", order: 13, when: "always", keywords: "whiteboard canvas infinite mind map sticky notes collect", run: async () => (await import("./board.js")).openBoard() },
      { id: "board-clip", title: "Clip a part of a page to the board", label: "Clip to board", group: "Board", icon: "board-clip", ribbon: "study", order: 14, checked: () => activeTool() === "board-clip", keywords: "snip cut picture whiteboard", run: async () => (await collect()).startClip() },
      { id: "board-page", title: "Add this page to the board", group: "Board", icon: "board", order: 15, run: async () => (await collect()).addPages([app.view.page]) },
      { id: "board-pages", title: "Add several pages to the board…", group: "Board", icon: "board", order: 16, run: async () => (await collect()).askPages() },
      { id: "board-highlights", title: "Add all highlights of this file to the board", group: "Board", icon: "board", order: 17, when: () => !!app.doc, keywords: "quotes annotations", run: async () => (await collect()).addHighlights() },
    );
    selectionAction({ id: "board-quote", title: "Add to board", icon: "board", order: 41, run: async (selection) => (await collect()).addSelection(selection) });
  },
};
