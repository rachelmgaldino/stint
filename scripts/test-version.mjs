// Prints the version of a test build: a pull request's, or the wave's.
// Usage: node scripts/test-version.mjs <pr|wave> <build>
//
// A test build is the next patch with the PR and build number after it, such
// as 1.4.4-pr.49.120 while main is at 1.4.3 (1.4.4-wave.7 for the wave's):
// newer than the release it was built on, older than the release that ships
// it, and different on every push.
import { readFileSync } from "node:fs";

const [which, run] = process.argv.slice(2);
const pr = Number(which);
const build = Number(run);
if ((which !== "wave" && !Number.isInteger(pr)) || !Number.isInteger(build)) {
  console.error("Usage: node scripts/test-version.mjs <pr|wave> <build>");
  process.exit(1);
}

const [major, minor, patch] = JSON.parse(readFileSync("package.json", "utf8")).version.split(".").map(Number);
console.log(`${major}.${minor}.${patch + 1}-${which === "wave" ? "wave" : `pr.${pr}`}.${build}`);
