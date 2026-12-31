import assert from "node:assert/strict";
import { test } from "node:test";
import { failureTone } from "./chat-failure-card.ts";

test("a card that waits on you is amber, and a reply that failed is red (#7205)", () => {
  for (const code of ["harness_auth_required", "runtime_signed_out", "harness_usage_limit", "project_root_required", "project_root_unconfirmed",
    "action_refused", "write_permission_denied", "model_runtime_mismatch", "runtime_missing", "runtime_outdated", "chat_run_active", "local_server_unreachable"]) {
    assert.equal(failureTone(code), "attention", code);
  }
  for (const code of ["runtime_process_failed", "runtime_timed_out", "harness_empty_response", "transcript_save_failed", "chat_delete_failed", "HTTP 500", null]) {
    assert.equal(failureTone(code), "failure", String(code));
  }
});

test("a code Cave has no words for reads as a failure, since no fix is known", () => {
  assert.equal(failureTone("brand_new_problem"), "failure");
});
