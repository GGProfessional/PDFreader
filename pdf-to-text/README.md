# PDF to text

A small Windows app that gets the text out of PDFs, including scans where the text cannot be highlighted, and saves it as `.txt`. It reads English. It works offline and your files stay on your computer.

This is separate from Folio, the reader in the rest of this repository.

## Install

1. Open the [installer builds](https://github.com/GGProfessional/PDFreader/actions/workflows/pdf-to-text.yml), choose the latest run with a green tick, and download `pdf-to-text-windows` (you need to be signed in to GitHub).
2. Unzip it and run `PDF-to-text-Setup-….exe`. A shortcut appears on your desktop.
3. The installer is not signed, so Windows may say "Windows protected your PC". Choose **More info**, then **Run anyway**.

Check important names, dates and numbers: text read from a scan can be wrong.

## Work on the code

Node.js 22.12 or newer: `npm ci`, then `npm start`, `npm test` or `npm run dist`.
