/*
 * Updates the installed app for real, from a stand-in for GitHub: a damaged update must be refused, and a good
 * one must be downloaded, installed on closing, and leave notes alone. Windows only, run by GitHub Actions.
 *
 * Usage: node test/update.mjs <installed Folio.exe> <folder with this build> <folder with a newer build>
 * CERTIFICATE and CERTIFICATE_PASSWORD name a .pfx for GitHub's host names that this computer trusts.
 */
import { chromium, expect } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer as createTlsServer } from "node:https";
import { createServer } from "node:http";
import { connect } from "node:net";
import { basename, join } from "node:path";
import { Transform } from "node:stream";
import { tempFolder } from "./helpers.mjs";

const [exe, oldBuild, newBuild] = process.argv.slice(2);
const versionIn = (folder) => /^version: (.+)$/m.exec(readFileSync(join(folder, "latest.yml"), "utf8"))[1].trim();
const [oldVersion, newVersion] = [versionIn(oldBuild), versionIn(newBuild)];
const builds = { [oldVersion]: oldBuild, [newVersion]: newBuild };
const DOWNLOADS = "release-assets.githubusercontent.com";

let damage = true;
let fullDownloads = 0;
let installerBytes = 0;
const ids = new Set();

const release = (tag, names) => ({ tag_name: tag, draft: false, prerelease: false, assets: names.map((name) => ({ name, state: "uploaded" })) });
const ours = (version) => release(`v${version}`, readdirSync(builds[version]).filter((name) => /^(latest\.yml|Folio-Setup-.*)$/.test(name)));

const github = createTlsServer({ pfx: readFileSync(process.env.CERTIFICATE), passphrase: process.env.CERTIFICATE_PASSWORD }, (request, response) => {
  const { pathname } = new URL(request.url, "https://x");
  const host = request.headers.host;
  if (request.headers["x-user-staging-id"]) ids.add(request.headers["x-user-staging-id"]);
  if (host === "api.github.com" && pathname === "/repos/GGProfessional/PDFreader/releases") {
    response.setHeader("Content-Type", "application/json");
    return response.end(JSON.stringify([release("max-v500.0.0", ["latest.yml", "Folio-Max-Setup-500.0.0.exe"]), ours(newVersion), ours(oldVersion)]));
  }
  const [, version, name] = /\/releases\/download\/v([^/]+)\/([^/]+)$/.exec(pathname) ?? [];
  const file = builds[version] && join(builds[version], basename(name));
  if (!file || !existsSync(file)) { response.statusCode = 404; return response.end(); }
  if (host === "github.com") { response.writeHead(302, { Location: `https://${DOWNLOADS}${pathname}` }); return response.end(); }

  const size = statSync(file).size;
  const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? "");
  const [start, end] = range ? [Number(range[1]), Number(range[2])] : [0, size - 1];
  response.writeHead(range ? 206 : 200, { "Content-Length": end - start + 1, "Accept-Ranges": "bytes", ...(range && { "Content-Range": `bytes ${start}-${end}/${size}` }) });
  const installer = name.endsWith(".exe");
  let first = damage && installer;
  createReadStream(file, { start, end }).pipe(new Transform({
    transform(chunk, _encoding, done) {
      if (installer) installerBytes += chunk.length;
      if (first) { chunk = Buffer.from(chunk); chunk[chunk.length - 1] ^= 1; first = false; }
      done(null, chunk);
    },
  })).pipe(response).on("finish", () => { if (installer && !range) fullDownloads++; });
});
await new Promise((done) => github.listen(0, "127.0.0.1", done));

// Everything the app sends to the network comes through here, so this also shows whom it contacts.
const contacted = new Set();
const proxy = createServer((request, response) => { contacted.add(request.url); response.statusCode = 502; response.end(); });
proxy.on("connect", (request, socket) => {
  socket.on("error", () => {});
  contacted.add(request.url);
  if (!["api.github.com:443", "github.com:443", `${DOWNLOADS}:443`].includes(request.url)) return socket.destroy();
  const upstream = connect(github.address().port, "127.0.0.1", () => { socket.write("HTTP/1.1 200 OK\r\n\r\n"); upstream.pipe(socket); socket.pipe(upstream); });
  upstream.on("error", () => socket.destroy());
  socket.on("close", () => upstream.destroy());
});
await new Promise((done) => proxy.listen(0, "127.0.0.1", done));

const data = join(tempFolder(), "data");
const port = 9334;
let child;
async function start() {
  child = spawn(exe, [`--user-data-dir=${data}`, `--remote-debugging-port=${port}`, `--proxy-server=127.0.0.1:${proxy.address().port}`, "--proxy-bypass-list=<-loopback>"], { stdio: "ignore" });
  let browser;
  await expect.poll(async () => { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null); return !!browser; }, { timeout: 60_000 }).toBe(true);
  const page = browser.contexts()[0].pages()[0];
  await expect(page.locator("#welcome-open")).toBeVisible({ timeout: 15_000 });
  return page;
}
/** Closes the window as a person would, and waits for the app to end. */
async function close() {
  const ended = new Promise((done) => child.once("exit", done));
  execFileSync("taskkill", ["/PID", String(child.pid)]);
  await ended;
}
const installed = () => { try { return execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Item -LiteralPath '${exe}' -ErrorAction Stop).VersionInfo.ProductVersion`], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };
const isInstalled = (version) => installed().startsWith(version);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

let failed = false;
try {
  expect(isInstalled(oldVersion)).toBe(true);

  let page = await start();
  await page.locator("#btn-notes").click();
  await page.locator("#notes-text").fill("Still here after the update");
  await expect.poll(() => fullDownloads, { timeout: 120_000 }).toBeGreaterThan(0);
  await pause(5000);
  await expect(page.locator("#toast")).not.toContainText("is ready");
  await close();
  await pause(15_000);
  expect(isInstalled(oldVersion)).toBe(true);
  console.log("A damaged update is refused.");

  damage = false;
  installerBytes = 0;
  page = await start();
  await expect(page.locator("#toast")).toHaveText(`Folio ${newVersion} is ready. It installs when you close the app.`, { timeout: 120_000 });
  const size = statSync(join(newBuild, `Folio-Setup-${newVersion}.exe`)).size;
  console.log(`Downloaded ${(installerBytes / 1e6).toFixed(1)} MB of a ${(size / 1e6).toFixed(1)} MB installer.`);
  expect(installerBytes).toBeLessThan(size / 2);
  await close();
  await expect.poll(() => isInstalled(newVersion), { timeout: 120_000, intervals: [2000] }).toBe(true);
  await expect.poll(() => execFileSync("tasklist").toString().includes("Folio-Setup"), { timeout: 60_000 }).toBe(false);
  console.log(`Closing the app installed ${newVersion}.`);

  page = await start();
  expect(await page.evaluate(() => navigator.userAgent)).toContain(`/${newVersion} `);
  if (await page.locator("#notes").isHidden()) await page.locator("#btn-notes").click();
  await expect(page.locator("#notes-text")).toHaveValue("Still here after the update");
  await pause(6000);
  await expect(page.locator("#toast")).not.toContainText("is ready");
  await close();
  console.log("The updated app opens with the notes in place.");

  expect([...contacted].sort()).toEqual(["api.github.com:443", "github.com:443", `${DOWNLOADS}:443`]);
  expect([...ids]).toEqual(["00000000-0000-0000-0000-000000000000"]);
  console.log("It contacted only GitHub, without an ID of its own.");
} catch (error) {
  failed = true;
  console.error(error);
  console.error({ installed: installed(), contacted: [...contacted], fullDownloads, installerBytes });
  child?.kill();
}
process.exit(failed ? 1 : 0);
