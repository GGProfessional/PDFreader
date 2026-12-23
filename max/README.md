# Folio Max

The large edition of [Folio](../README.md): a PDF reader for Windows with everything in it. Tabs and split view, drawing and signing, tools for whole PDFs, text recognition for scans, flashcards, and a few games. Everything stays on your computer: there is no account, no server and no tracking.

Folio is the simple version and stays as it is. You can have both.

**[See everything it can do](FEATURES.md)**

## Install

1. Open the [releases](https://github.com/GGProfessional/PDFreader/releases) and find the newest one named **Folio Max**. The releases of Folio are in the same list.
2. Under **Assets**, download `Folio-Max-Setup-….exe` and run it. It installs for your Windows account only and does not need administrator rights.
3. Windows may show "Windows protected your PC", because the installer is not signed with a paid certificate. If you downloaded it from the link above, choose **More info**, then **Run anyway**.

Folio Max installs beside Folio and keeps its own data, so neither one changes the other.

To open PDFs with Folio Max by default, right-click a PDF, choose **Open with > Choose another app**, pick Folio Max and select **Always**.

The app does not update itself. To update, install a newer release over the old one. Your notes, marks and library stay.

## First steps

1. Drop a PDF on the window, or press `Ctrl+O`.
2. Press `Ctrl+K` and type what you want to do. This finds every command, and it is the quickest way around.
3. Select some text. A small bar shows what you can do with it.
4. Press `F1` to see all features, or choose **Take the tour** or **Open the sample PDF** there.
5. Press `D` for the next theme, and `?` for the shortcuts. You can change them all.

## Bring your things from Folio

1. In Folio, open the **⋯** menu and choose **Back up notes and highlights**.
2. In Folio Max, press `Ctrl+K`, choose **Bring your things from Folio** and pick the file you saved.

Your notes, highlights and bookmarks come over. Highlights appear when you open the same PDFs. Folio keeps everything too.

## Back up

Press `Ctrl+K` and choose **Back up everything**. You get one file with your notes, marks, library and settings. It does not have the PDFs in it and it is not encrypted, so keep it in a safe place. **Restore a backup** brings it back and never replaces what is already there.

## Privacy and security

- The app blocks every request to the internet. Text recognition, summaries, references and reading aloud all work on your computer. A web link in a PDF opens in your browser, after you confirm it.
- Your original PDFs never change. What you mark is kept beside them until you save a copy.
- Notes, marks, reading statistics and the text of your PDFs (for searching) are stored unencrypted in your Windows profile. Anyone who can use your Windows account can read them.

See [SECURITY.md](SECURITY.md) for how the app protects you from harmful PDFs, and what it cannot protect.

## Work on the code

You need [Node.js](https://nodejs.org) 22.12 or newer. Run these in the `max` folder:

```
npm ci
npm start        # build and run
npm test         # build and test in Electron
npm run dist     # build the Windows installer into release/
```

Each feature also has a check that runs in a plain browser. Install the browser once with `npx playwright install chromium`, build with `npm run build`, then run for example `node test/reading.check.mjs`.

| Path | What it holds |
| --- | --- |
| `src/core/` | The reader: tabs, pages, search, commands, panels, storage |
| `src/features/` | One folder for each feature. A feature never imports another one |
| `desktop/` | The Windows app around the page |
| `scripts/build.mjs` | Packs everything into `dist/`. It finds the features by itself |
| `test/` | Tests of the app, a check for each feature, and a check of the finished installer |

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the parts fit together and how to add a feature.

## Publish a version

1. Change `version` in `max/package.json` and commit it.
2. Push a tag that starts with `max-v`, with the same number:

```
git tag max-v1.0.1
git push origin max-v1.0.1
```

GitHub tests the app, builds the installer, tries it, and publishes the release with the installer and its checksum. This takes a while.

You can also [make the release by hand](https://github.com/GGProfessional/PDFreader/releases/new) with a new tag such as `max-v1.0.1`. In that case untick **Set as the latest release**, because the README of Folio links to the latest release. GitHub adds the installer when it is ready.

## Third-party software

[PDF.js](https://github.com/mozilla/pdf.js), [Tesseract.js](https://github.com/naptha/tesseract.js) and [jsQR](https://github.com/cozmo/jsQR) (Apache 2.0), [pdf-lib](https://github.com/cantoo-scribe/pdf-lib) and [fflate](https://github.com/101arrowz/fflate) (MIT), [Electron](https://www.electronjs.org) (MIT) and [Hanken Grotesk](https://github.com/marcologous/hanken-grotesk) (SIL OFL 1.1). License texts are in `licenses/` and are installed with the app.
