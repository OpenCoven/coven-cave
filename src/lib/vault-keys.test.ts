import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadVaultKeyRecord, parseTopLevelVaultKeys, resolveVaultYamlPath } from "./vault-keys.ts";

const keys = (yaml: string) => Object.keys(parseTopLevelVaultKeys(yaml));

test("only top-level names count, quoted or not", () => {
  assert.deepEqual(keys(`---
# comment: no
OPENAI_API_KEY:
  ref: op://vault/item
  nested: x
"QUOTED KEY": 1
'it''s': 2
PLAIN : 3
...
`), ["OPENAI_API_KEY", "QUOTED KEY", "it's", "PLAIN"]);
});

test("a value or a list item is not mistaken for a name", () => {
  assert.deepEqual(keys("https://example.com\n- item\nno-colon\n"), []);
  assert.deepEqual(keys("A: https://example.com:8080/x\r\nB: two\r\n"), ["A", "B"]);
});

test("a JSON vault is read the same way", () => {
  assert.deepEqual(keys('{"A": {"B": 1}, "C": 2}'), ["A", "C"]);
  assert.deepEqual(keys("   "), []);
});

test("the vault file can be moved, and a missing one has no names", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vault-keys-"));
  const before = process.env.COVEN_VAULT_FILE;
  try {
    process.env.COVEN_VAULT_FILE = `  ${path.join(dir, "vault.yaml")}  `;
    assert.equal(resolveVaultYamlPath(), path.join(dir, "vault.yaml"));
    assert.deepEqual(loadVaultKeyRecord(), {});
    writeFileSync(path.join(dir, "vault.yaml"), "TOKEN: x\n");
    assert.deepEqual(loadVaultKeyRecord(), { TOKEN: true });
  } finally {
    if (before === undefined) delete process.env.COVEN_VAULT_FILE; else process.env.COVEN_VAULT_FILE = before;
    rmSync(dir, { recursive: true, force: true });
  }
});
