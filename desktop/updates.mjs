/*
 * Updates: looks at this project's GitHub releases once per start, downloads a newer version in the
 * background, and installs it when the person closes the app. Every failure is silent, because the next
 * start tries again and the reader works without it.
 *
 * This runs in the app's own process and network session. The page that shows PDFs stays offline.
 */
import { app, session } from "electron";
import { pickVersion } from "./releases.mjs";

const REPOSITORY = "GGProfessional/PDFreader";

async function update(onReady) {
  const { default: { autoUpdater, NoOpLogger } } = await import("electron-updater");
  const network = session.fromPartition("electron-updater", { cache: false }); // the session electron-updater itself uses
  network.setSpellCheckerEnabled(false);
  const response = await network.fetch(`https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`, { headers: { Accept: "application/vnd.github+json" } });
  if (!response.ok) return;
  const version = pickVersion(await response.json(), app.getVersion());
  if (!version) return;

  const folder = (v) => `https://github.com/${REPOSITORY}/releases/download/v${v}/`;
  autoUpdater.logger = new NoOpLogger();
  autoUpdater.on("error", () => {}); // the promises below report the same errors
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  // electron-updater would send a lasting random ID with every request. Send the same one for everybody.
  autoUpdater.requestHeaders = { "x-user-staging-id": "00000000-0000-0000-0000-000000000000" };
  autoUpdater.setFeedURL({ provider: "generic", url: folder(version), useMultipleRangeRequest: false });
  const found = await autoUpdater.checkForUpdates();
  if (!found?.isUpdateAvailable || found.updateInfo.version !== version) return;
  await autoUpdater.downloadUpdate(); // checks the SHA-512 in latest.yml, and from here on quitting installs it
  onReady(version);
}

export function startUpdates(onReady) {
  if (!app.isPackaged || process.platform !== "win32") return;
  // Opening the PDF comes first.
  setTimeout(() => update(onReady).catch(() => {}), 3000);
}
