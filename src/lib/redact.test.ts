import assert from "node:assert/strict";
import { test } from "node:test";
import { countRedactions, redact } from "./redact.ts";

const filler = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6";
const labelled = (label: string, value: string) => `${label}: "${value}"`;

test("known kinds of secret are hidden and the words around them stay", () => {
  const secrets = {
    openai: `sk-proj-${filler}`,
    github_pat: `ghp_${filler}`,
    aws_access_key: `AKIA${"ABCDEFGHIJKLMNOP"}`,
    google_api: `AIza${filler}`,
    slack_token: `xoxb-${filler}`,
    stripe_secret: `sk_live_${filler}`,
    jwt: `eyJ${filler}.eyJ${filler}.${filler}`,
    tg_bot_token: `123456789:${filler}`,
  };
  for (const [name, secret] of Object.entries(secrets)) {
    assert.deepEqual(redact(`before ${secret} after`), {
      text: `before [REDACTED:${name}] after`,
      redactions: { [name]: 1 },
    });
  }
});

test("a fine-grained GitHub token is hidden", () => {
  assert.equal(redact(`Use github_pat_${filler}_${filler} to push`).text, "Use [REDACTED:github_pat] to push");
});

test("a private key is hidden through its last line", () => {
  const key = `-----BEGIN ${"OPENSSH"} PRIVATE KEY-----\n${filler}\n${filler}\n-----END ${"OPENSSH"} PRIVATE KEY-----`;
  assert.equal(redact(`key:\n${key}\ndone`).text, "key:\n[REDACTED:private_key_block]\ndone");
});

test("labelled passwords and env lines keep the label and lose the value", () => {
  assert.equal(redact(labelled("password", "hunter2!")).text, labelled("password", "[REDACTED:password_assignment]"));
  assert.equal(redact(`Authorization: Bearer ${filler}`).text, "Authorization: Bearer [REDACTED:bearer]");
  const env = redact("PORT=3000\nDB_PASSWORD=correct-horse\nNAME=cave").text;
  assert.equal(env, "PORT=3000\nDB_PASSWORD=[REDACTED:env_secret_line]\nNAME=cave");
});

test("one labelled secret counts once and keeps its kind", () => {
  for (const [line, hidden] of [
    [`OPENAI_API_KEY=sk-proj-${filler}`, "OPENAI_API_KEY=[REDACTED:openai]"],
    [`GITHUB_TOKEN="ghp_${filler}" # mine`, 'GITHUB_TOKEN="[REDACTED:github_pat]" # mine'],
    [labelled("token", `sk-ant-api03-${filler}`), labelled("token", "[REDACTED:anthropic]")],
  ]) {
    const { text, redactions } = redact(line);
    assert.equal(text, hidden);
    assert.equal(countRedactions(redactions), 1, line);
  }
});

test("a value that only starts like a known secret is still hidden to its end", () => {
  const value = `sk-proj-${filler}.and-the-rest`;
  assert.equal(redact(`DB_PASSWORD=${value}`).text, "DB_PASSWORD=[REDACTED:env_secret_line]");
  assert.equal(redact(labelled("password", value)).text, labelled("password", "[REDACTED:password_assignment]"));
});

test("ordinary notes come back unchanged", () => {
  const note = "The token count was 1200. Ask sk-team about the password reset.";
  assert.deepEqual(redact(note), { text: note, redactions: {} });
});

test("each secret counts, and a second file starts from zero", () => {
  const { redactions } = redact(`ghp_${filler} ghp_${filler} AKIA${"ABCDEFGHIJKLMNOP"}`);
  assert.deepEqual(redactions, { github_pat: 2, aws_access_key: 1 });
  assert.equal(countRedactions(redactions), 3);
  assert.equal(countRedactions(redact("nothing here").redactions), 0);
});
