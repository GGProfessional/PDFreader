# Folio

A PDF reader for Windows with highlights and notes. Everything stays on your computer: there is no account, no server and no tracking. The app goes online only to get its own updates from GitHub.

## Install

1. Open the [latest release](https://github.com/GGProfessional/PDFreader/releases/latest) and download `Folio-Setup-….exe`.
2. Run it. It installs for your Windows account only and does not need administrator rights.
3. Windows may show "Windows protected your PC", because the installer is not signed with a paid certificate. If you downloaded it from the link above, choose **More info**, then **Run anyway**.

To open PDFs with Folio by default, right-click a PDF, choose **Open with > Choose another app**, pick Folio and select **Always**.

## Updates

From version 1.2.0, the app updates itself. Each time it opens, it asks GitHub for a newer release, downloads it in the background, and installs it when you close the app. Your notes and highlights stay. Without a connection it just tries again next time.

Version 1.1.0 and older cannot do this, so install 1.2.0 over them by hand once.

## What it does

- Opens PDFs by drag and drop, from the file picker, or by double-clicking them in Explorer
- Search, page thumbnails, contents, zoom, rotation, bookmarks, printing and text extraction
- Highlights: select text and click a color. Click a highlight later to change its color or remove it
- Notes: one panel with tabs, beside any PDF you read
- Light and dark mode, and keyboard shortcuts (press `?` for the list)

## Folio Max

[Folio Max](max/README.md) is a second, much larger edition for those who want everything: tabs, split view, drawing and signing, tools for whole PDFs, text recognition, flashcards and [a lot more](max/FEATURES.md). It installs beside Folio with its own data, and can take over your notes and highlights. Its installer, `Folio-Max-Setup-….exe`, is in the same list of [releases](https://github.com/GGProfessional/PDFreader/releases).

## Bring notes from the browser version

1. In the browser version, open the **⋯** menu and choose **Back up notes and highlights**. An older copy without that option has to be replaced by `pdf-reader.html` from this version first: save it over the old file, in the same place.
2. In the app, open **⋯** and choose **Restore a backup**. Nothing already in the app is overwritten.

The backup is a plain, unencrypted file. It is also the way to protect your notes against a lost or broken computer.

## Security

See [SECURITY.md](SECURITY.md) for how the app protects you from harmful PDFs, and what it cannot protect.

## Work on the code

You need [Node.js](https://nodejs.org) 22.12 or newer.

```
npm ci
npm start        # build and run
npm test         # build and test in Electron
npm run dist     # build the Windows installer into release/
```

| Path | What it holds |
| --- | --- |
| `src/` | The reader page: HTML, CSS and JavaScript |
| `scripts/build.mjs` | Packs the page, PDF.js and the font into `dist/pdf-reader.html`, which also works alone in a browser |
| `desktop/` | The Windows app around the page, and its updates |
| `test/` | Tests of the app, and checks of the finished installer and of a real update |

To publish a version, change `version` in `package.json`, then publish a [new release](https://github.com/GGProfessional/PDFreader/releases/new) with a matching tag such as `v1.2.0`. GitHub builds and tests the installer and adds it to the release a few minutes later. Installed apps then update to it. The tag and the version have to match, or they will not see it.

## Third-party software

[PDF.js](https://github.com/mozilla/pdf.js) (Apache 2.0), [Electron](https://www.electronjs.org) (MIT), [electron-updater](https://www.electron.build/auto-update) (MIT) and [Hanken Grotesk](https://github.com/marcologous/hanken-grotesk) (SIL OFL 1.1). Licence texts are in `licenses/` and are installed with the app.
