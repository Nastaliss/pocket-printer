// Node runs this file directly, without a build step. The project has no Node types, so tsc does not check it:
// keep the logic in changelog.ts, which the tests cover.
import { readFileSync, writeFileSync } from "node:fs";
import { checkTag, readNotes, release } from "./changelog.ts";

const [command, tag] = process.argv.slice(2);
const changelog = readFileSync("CHANGELOG.md", "utf8");
const { version } = JSON.parse(readFileSync("package.json", "utf8"));

if (command === "check") {
  readNotes(changelog, "Unreleased");
} else if (command === "release") {
  const day = new Date().toISOString().slice(0, 10);
  writeFileSync("CHANGELOG.md", release(changelog, version, day));
} else if (command === "notes") {
  checkTag(tag, version);
  console.log(readNotes(changelog, version));
} else {
  throw new Error("Usage: release.ts check | release | notes <tag>");
}
