# Security

A PDF can come from anyone, so Folio treats every PDF as untrusted.

## What protects you

- **Sandbox.** PDFs are read and drawn in a sandboxed process with no access to Node.js or to your files. The only thing it can ask the app for is a PDF you opened from Explorer.
- **No network.** The app blocks every request to the internet, so a PDF cannot report that you opened it. The tests check that the app itself contacts nobody.
- **No scripts from PDFs.** JavaScript inside PDFs is not run. A content security policy allows only the app's own script.
- **Links ask first.** Only web and email links work, and you see the full address before your browser opens.
- **Locked program files.** The app checks that its code was not changed, and switches that would turn it into a general Node.js program are off.
- **Careful builds.** Dependencies are pinned, installed without running their scripts, and checked for known problems. GitHub builds the installer from this repository and records that.

## What it does not protect

- Notes, highlights and copies of recent PDFs are stored unencrypted in your Windows profile. Anyone who can use your Windows account can read them. **Clear all** on the start screen removes the recent PDFs.
- The installer is not signed, so Windows cannot confirm who made it. Download it only from this repository's releases. To check a download, compare `Get-FileHash Folio-Setup-….exe` in PowerShell with `SHA256SUMS.txt`, or run `gh attestation verify Folio-Setup-….exe --repo GGProfessional/PDFreader`.
- The app does not update itself. New versions of Electron and PDF.js fix security problems, so install new releases when they appear.

No software is completely safe. If you do not trust a PDF, do not open it.

## Report a problem

Use **Security > Report a vulnerability** in this repository if it is available. Otherwise open an issue without the details and ask for a private way to send them.
