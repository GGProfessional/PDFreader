/* Chooses which release to update to. Apart from updates.mjs so that the tests can use it without Electron. */

const numbers = (version) => version.split(".").map(Number);
function isNewer(a, b) {
  const [x, y] = [numbers(a), numbers(b)];
  const i = x.findIndex((n, at) => n !== y[at]);
  return i >= 0 && x[i] > y[i];
}

/**
 * The newest version of this app that is ready to install, or null. GitHub's own "latest release" will not do:
 * other apps may be released from the same repository, and a new release has no installer for its first minutes.
 */
export function pickVersion(releases, current) {
  let best = null;
  for (const { tag_name: tag, draft, prerelease, assets } of releases) {
    const version = /^v(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(tag)?.[1];
    if (!version || draft || prerelease || !isNewer(version, best ?? current)) continue;
    const ready = (name) => assets.some((asset) => asset.name === name && asset.state === "uploaded");
    if (ready("latest.yml") && ready(`Folio-Setup-${version}.exe`)) best = version;
  }
  return best;
}
