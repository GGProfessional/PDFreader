/* Runs a command, and opens the sample PDF first when it needs a document and none is open. */
import { app, isAvailable, runCommand, toast } from "../../core/api.js";

export async function attempt(item) {
  if (!isAvailable(item) && !app.tab) {
    await (await import("./sample.js")).openSample();
    await new Promise((done) => setTimeout(done, 150)); // the first page appears before something opens on top of it
  }
  if (!isAvailable(item)) return toast(`“${item.title}” has nothing to work on yet.`);
  return runCommand(item);
}
