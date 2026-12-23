# Security

A PDF can come from anyone, so Folio Max treats every PDF as untrusted. It has many more features than Folio, but they all run inside the same locked box.

## What protects you

- **Sandbox.** PDFs are read, drawn and edited in a sandboxed process with no access to Node.js or to your files. It can read only the app's own files and PDFs that you opened yourself.
- **It never sees where your files are.** For each PDF you open, the app hands the page a random token. With it, the page can read that one file again, for example from your library. It cannot ask for a file by its path.
- **No network.** The app blocks every request to the internet, so a PDF cannot report that you opened it. Text recognition, summaries and everything else work on your computer. The tests check that the app itself contacts nobody.
- **No scripts from PDFs.** JavaScript inside PDFs is not run. A content security policy allows only the app's own scripts, and no script text that is made while the app runs.
- **Links ask first.** Only web and email links work, and you see the full address before your browser opens.
- **Few permissions.** The page may write to the clipboard, use the full screen and keep its data. Camera, microphone, location, notifications and reading the clipboard are refused.
- **Locked program files.** The app checks that its code was not changed, and switches that would turn it into a general Node.js program are off.
- **Careful builds.** Dependencies are pinned, installed without running their scripts, and checked for known problems. GitHub builds the installer from this repository and records that.

## What it does not protect

- Notes, annotations, reading statistics, the searchable text of your PDFs and small pictures of them (their covers and the page you saw last) are stored unencrypted in your Windows profile, with a list of the places of the PDFs you opened. Anyone who can use your Windows account can read them. The text and the last page of password-protected PDFs are not kept, but your notes and annotations on them are.
- Removing something with the redaction tool changes only the copy that you save. The original file stays as it was.
- The installer is not signed, so Windows cannot confirm who made it. Download it only from this repository's releases. To check a download, compare `Get-FileHash Folio-Max-Setup-….exe` in PowerShell with `SHA256SUMS.txt`, or run `gh attestation verify Folio-Max-Setup-….exe --repo GGProfessional/PDFreader`.
- The app does not update itself. New versions of Electron and PDF.js fix security problems, so install new releases when they appear.

No software is completely safe. If you do not trust a PDF, do not open it.

## Report a problem

Use **Security > Report a vulnerability** in this repository if it is available. Otherwise open an issue without the details and ask for a private way to send them.
