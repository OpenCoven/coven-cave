import assert from "node:assert/strict";
import { test } from "node:test";
import { browserFailureCopy, browserTabTitle, defaultPinnedTabs, isCaveAddress, normalizeBrowserUrl, resolveRestoredBrowserNavigation } from "./browser-tab-state.ts";

test("browser URLs retain convenience input and safe navigation rules", () => {
  assert.equal(normalizeBrowserUrl("localhost:3000/docs"), "http://localhost:3000/docs");
  assert.equal(normalizeBrowserUrl("opencoven.ai"), "https://opencoven.ai/");
  assert.equal(normalizeBrowserUrl("javascript:alert(1)"), "https://www.google.com/search?q=javascript%3Aalert(1)");
});

test("every failure says what happened and offers one next step", () => {
  const url = "https://www.example.com/a?b=c";
  assert.deepEqual(browserFailureCopy("not-found", url), {
    headline: "Couldn't find example.com", detail: "Check the address for a typo, then try again.", action: "retry",
  });
  assert.equal(browserFailureCopy("no-answer", "http://localhost:5173/").headline, "localhost:5173 isn't answering");
  assert.equal(browserFailureCopy("crashed", url).action, "reload");
  assert.equal(browserFailureCopy("not-secure", "http://example.com/").action, "external");
  assert.equal(browserFailureCopy("a-new-reason" as never, url).headline, "Couldn't open example.com");
});

test("tab titles prefer supplied page titles and compact host names", () => {
  assert.equal(browserTabTitle("https://www.opencoven.ai/docs", "Docs"), "Docs");
  const long = "Garden notes for the longest night of the year";
  assert.equal(browserTabTitle("https://one.test/", long), long, "a title is not cut mid-word");
  assert.equal(browserTabTitle("https://www.opencoven.ai/docs", "https://www.opencoven.ai/docs"), "opencoven.ai");
});

test("a removed restored tab falls back without applying its old address", () => {
  const result = resolveRestoredBrowserNavigation(defaultPinnedTabs(), "removed-tab", "https://example.test/old");
  assert.deepEqual(result, {
    activeTabId: "browser-start",
    address: "",
    restoredTabExists: false,
  });
});

test("the Browser recognises every way to spell Cave's own address", () => {
  const here = { origin: "http://127.0.0.1:3020", hostname: "127.0.0.1", port: "3020" };
  for (const raw of [
    "http://127.0.0.1:3020/", "http://localhost:3020/api", "http://LOCALHOST.:3020/", "http://cave.localhost:3020/",
    "http://127.9.9.9:3020/", "http://2130706433:3020/", "http://0.0.0.0:3020/", "http://[::1]:3020/", "http://[::]:3020/",
    "http://[::ffff:127.0.0.1]:3020/", "http://[::ffff:0.0.0.0]:3020/",
  ]) assert.equal(isCaveAddress(raw, here), true, raw);
  for (const raw of [
    "http://127.0.0.1:5173/demo", "http://localhost/", "http://example.com:3020/", "http://192.168.1.20:3020/",
    "https://opencoven.ai/", "not an address",
  ]) assert.equal(isCaveAddress(raw, here), false, raw);
  const phone = { origin: "https://cave.example.ts.net", hostname: "cave.example.ts.net", port: "" };
  assert.equal(isCaveAddress("https://cave.example.ts.net/chat", phone), true);
  assert.equal(isCaveAddress("http://localhost/", phone), false, "that is the phone, not Cave");
});
