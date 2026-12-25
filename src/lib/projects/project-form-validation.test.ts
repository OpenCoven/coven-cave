// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  folderKey,
  folderLeaf,
  hasFieldErrors,
  isAbsoluteFolder,
  validateNewProject,
  validateProjectFolder,
  validateTaskTitle,
} from "./project-form-validation.ts";
import { validateProjectName, validateRepoDraft } from "../project-setup-validation.ts";

const registered = [
  { name: "Coven Cave", root: "/Users/val/code/coven-cave" },
  { name: "Notes", root: "~/notes/" },
];

test("a folder must be chosen, absolute, and not registered already", () => {
  assert.equal(validateProjectFolder("  ", registered), "Choose a folder or type its path.");
  assert.equal(
    validateProjectFolder("code/app", registered),
    "Use an absolute path, like /Users/you/code/app or ~/code/app.",
  );
  assert.equal(validateProjectFolder("/Users/val/code/new-app", registered), null);
  assert.equal(validateProjectFolder("~/code/new-app", registered), null);
});

test("a duplicate is reported by the registered project's name, across spellings", () => {
  assert.equal(validateProjectFolder("/Users/val/code/coven-cave/", registered), "Already registered as Coven Cave.");
  assert.equal(validateProjectFolder("~/code/coven-cave", registered), "Already registered as Coven Cave.");
  assert.equal(validateProjectFolder("/Users/val/notes", registered), "Already registered as Notes.");
  assert.equal(folderKey("C:\\Users\\val\\code\\app\\"), "~/code/app");
});

test("absolute means rooted, home-relative, or a drive path", () => {
  for (const ok of ["/a", "~", "~/a", "C:\\a", "c:/a"]) assert.equal(isAbsoluteFolder(ok), true, ok);
  for (const bad of ["a/b", "./a", "~a", "C:a"]) assert.equal(isAbsoluteFolder(bad), false, bad);
});

test("the last path segment seeds the project name", () => {
  assert.equal(folderLeaf("/Users/val/code/hex-garden/"), "hex-garden");
  assert.equal(folderLeaf("~/code/app"), "app");
  assert.equal(folderLeaf("~"), "");
  assert.equal(folderLeaf(""), "");
});

test("the dialog validates with the same name and repository rules as project setup", () => {
  const errors = validateNewProject({ folder: "", name: "", repo: "not a repo" }, registered);
  assert.equal(errors.folder, "Choose a folder or type its path.");
  assert.equal(errors.name, validateProjectName(""));
  assert.equal(errors.repo, validateRepoDraft("not a repo"));
  assert.equal(hasFieldErrors(errors), true);
  const clean = validateNewProject({ folder: "~/code/app", name: "App", repo: "" }, registered);
  assert.equal(hasFieldErrors(clean), false, "the repository is optional");
});

test("a task needs a description a familiar can act on", () => {
  assert.equal(validateTaskTitle(""), "Describe the task first.");
  assert.equal(validateTaskTitle("fix it"), "A few more words, so a familiar knows what to do.");
  assert.equal(validateTaskTitle("Trim the cold-start bundle"), null);
});
