import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const dashboard = await read("apps/ios/CovenCave/CovenCave/Models/FamiliarDashboard.swift");
const models = await read("apps/ios/CovenCave/CovenCave/Models/Models.swift");

assert.match(
  dashboard,
  /enum FamiliarProfilePresentation[\s\S]{0,500}static let notSet = "Not set"/,
  "successful absent values use one explicit Not set contract",
);
assert.match(
  dashboard,
  /guard let memory = section\.data\?\.memory else \{ return "Unavailable" \}/,
  "memory failure is distinct from a successful empty read",
);
for (const field of ["imageProvider", "imageModel", "imageSize", "imageQuality"]) {
  assert.match(models, new RegExp(`var ${field}: String\\? = nil`), `the roster decodes ${field}`);
}

console.log("ios-familiar-profile.test.mjs: ok");
