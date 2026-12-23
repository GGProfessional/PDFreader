# How Folio Max is built

`src/core/` is the reader itself. Every folder in `src/features/` is a feature module that plugs into it. A feature never imports another feature; they talk through events and through the data of a document. `scripts/build.mjs` finds the features by itself.

```
src/features/<name>/index.js     export default { setup(api) { ... } }   small: registers commands, panels, layers
src/features/<name>/style.css    import it in index.js; prefix the class names with the feature's name
src/features/<name>/*.js         the real code, loaded with import("./file.js") when it is first used
src/features/<name>/assets.mjs   optional: files from node_modules that the app has to serve
```

Import what you need from `../../core/api.js` (each export is described where it is defined). Start-up speed matters: `index.js` files are loaded at every start, so keep them small and load the rest on demand.

## Building blocks

| Call | What it gives you |
| --- | --- |
| `command({ id, title, label, group, icon, keys, when, checked, keywords, ribbon, order, run })` | An action in Ctrl+K, and in a toolbar group with `ribbon` |
| `panel({ id, title, icon, side, order, keys, when, mount, show, hide })` | A panel in the left or right dock, with a button in the rail |
| `layer({ id, order, paint({ view, tab, doc, page, viewport, root }) })` and `repaint(id, doc, page)` | Drawing on pages |
| `tool({ id, cursor, down, move, up, hover, start, stop })` and `setTool(id)` | A pointer tool on pages |
| `selectionAction({ id, title, icon, label, main, order, run, render, when })` | Something to do with selected text |
| `overlay({ title, className, bare, onClose, onKey })` | A full-window layer |
| `dialog`, `formBox`, `confirmBox`, `toast`, `openMenu`, `working` | Windows, forms, messages, long work with progress and Cancel |
| `setting({ key, group, label, type, value, ... })`, `getSetting(key)` | A line in Settings |
| `statusItem({ id, side, title, run })` | A place in the status bar |
| `paletteSource((query) => results)` | Extra results in Ctrl+K |
| `exportHook(fn, needed, order)` | Adds things to saved and printed copies (pdf-lib) |
| `exportPdf(doc)`, `editPdf(bytes, password)`, `openBytes(bytes, name)`, `loadPdf(bytes)`, `renderPage(doc, n, { width })` | Working with PDFs |
| `doc.index` (`search`, `context`, `page(n)`, `ready`), `pageText(doc, n)`, `setPageTexts(doc, { n: text })` | The text of a document |
| `doc.history.do(label, redo, undo)` | Undo. Use it for every change of the person's data in a document |
| `prefs` (small, at once), `db.get/set/all(space, key)` (large, asynchronous) | Storage. Use your feature's name as the space |

## Events (`on(name, fn)`, `emit(name, data)`)

`doc-open`, `doc-ready`, `doc-close` `{ doc, tab }` · `tab-change` `{ tab, before }` (tab is null in the library) · `tabs-change` · `page-change` `{ tab, page }` · `scale-change`, `rotation-change`, `view-move` `{ tab }` · `page-render`, `text-render` `{ tab, page, div }` · `index-progress` `{ doc, done, total }`, `index-ready` `{ doc, cached }` · `saved-change` `{ doc, what, detail }` · `history-change` · `find-change` · `selection` · `command` (the command that runs) · `tool-change` · `panel-change` · `theme-change` · `pref-change` `{ key, value }` · `open-other` (dropped files that are not PDFs) · `escape` · `ready`.

Sent by one feature for another: `note-add` `{ text, doc, page }` and `note-restore` `{ note, done }` (handled by library), `card-add` `{ front, back, doc, page }` (handled by study), `celebrate` `{ text }` (handled by play), `goal-reached`.

## The data of a document: `doc.saved`

`{ page, rotation, hash, scale, scrollMode, spreadMode, seen, marks, annotations, data }`. Call `doc.changed("annotations" | "marks" | "data")` after a change. `data` is an object where each feature has one key with its own name.

`marks`: bookmarks, `{ id, page, title }`.

`annotations`: a list of

```
{ id, page, type, color: "#rrggbb", opacity: 0..1, width, comment, tags: [], created, modified, group? }
  highlight | underline | strike | squiggle   + rects: [[x1, y1, x2, y2], ...], text
  ink | marker                                + strokes: [[[x, y, pressure], ...], ...]
  rect | ellipse | cover                      + rect: [x1, y1, x2, y2], fill?
  line | arrow | poly | measure | area        + points: [[x, y], ...]
  text | note | stamp                         + rect, text, size?
  image | signature                           + rect, image: "data:image/png;base64,..."
```

All coordinates are PDF units of the page (origin bottom left), so they fit at every zoom and rotation. A text selection over several pages makes one annotation per page with the same `group`. Links to a place in a document are written `folio:<doc.id>#<page>`.

## Rules

- PDFs, backups and imported files are untrusted. Put their text into the page with `textContent` or `el()`, never with `innerHTML`. Check every value that is read from a file.
- No network. The content security policy in `desktop/policy.mjs` blocks it, and also inline scripts and `eval`.
- Plain words on screen: say what happens, sentence case, no jargon. Results that a simple method made (a summary, for example) are not called "AI".
- Colours come from the theme variables, so that all twelve themes work. Every control needs a label and has to work with the keyboard.
- Long work goes through `working(...)` so that it can be cancelled, and gives the page time to breathe.
