import assert from "node:assert/strict";
import test from "node:test";

import { isSecureHubCredentialTransport, normalizeHubUrl } from "./hub-url.ts";

test("an address made only of spaces and slashes counts as none", () => {
  for (const blank of ["", "   ", "/", " /// "]) assert.equal(normalizeHubUrl(blank), "");
});

test("trailing slashes go, and a typed scheme is kept whatever its case", () => {
  assert.equal(normalizeHubUrl(" https://hub.example/cave// "), "https://hub.example/cave");
  assert.equal(normalizeHubUrl("HTTPS://hub.example"), "HTTPS://hub.example");
  assert.equal(normalizeHubUrl("hub.example:8787/"), "http://hub.example:8787");
});

test("a token may travel over https, or over http to this computer", () => {
  for (const url of ["https://hub.example", "http://localhost:8787", "http://LOCALHOST", "http://127.0.0.1:8787", "http://[::1]:8787"]) {
    assert.equal(isSecureHubCredentialTransport(url), true, url);
  }
});

test("a token never travels over plain http to another computer, even one named like this one", () => {
  for (const url of [
    "http://hub.example", "http://192.168.1.20:8787", "http://localhost.evil.example", "http://127.0.0.1.evil.example",
    "http://localhost@evil.example", "ws://localhost:8787", "file:///etc/hosts", "localhost:8787", "",
  ]) {
    assert.equal(isSecureHubCredentialTransport(url), false, url);
  }
});
