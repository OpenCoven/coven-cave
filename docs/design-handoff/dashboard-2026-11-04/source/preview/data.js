/* Sample data for the standalone preview. Same rows as data/*.json. */
window.CAVE_DATA = {
 "runs": [
  {
   "run_id": "r3",
   "familiar": "Astra",
   "workspace": "wand-onboarding",
   "title": "Summarize Wand support threads",
   "origin": "Chat",
   "host": "studio-mac",
   "state": "running",
   "started": "2026-11-03T10:20:05",
   "updated": "2026-11-03T10:31:40",
   "summary": "Clustering 41 threads into themes",
   "attempt": 1,
   "receipt": ""
  },
  {
   "run_id": "r2",
   "familiar": "Astra",
   "workspace": "wand-onboarding",
   "title": "Publish brief as a draft PR",
   "origin": "Chat",
   "host": "studio-mac",
   "state": "awaiting_approval",
   "started": "2026-11-03T10:14:10",
   "updated": "2026-11-03T10:14:12",
   "summary": "Needs your decision: write to OpenCoven/docs",
   "attempt": 1,
   "receipt": ""
  },
  {
   "run_id": "r4",
   "familiar": "Astra",
   "workspace": "wand-onboarding",
   "title": "Refresh source list for the brief",
   "origin": "Research",
   "host": "studio-mac",
   "state": "outcome_unknown",
   "started": "2026-11-03T08:44:02",
   "updated": "2026-11-03T08:47:31",
   "summary": "Core restarted before a receipt was written",
   "attempt": 1,
   "receipt": ""
  },
  {
   "run_id": "r1",
   "familiar": "Astra",
   "workspace": "wand-onboarding",
   "title": "Compare onboarding in menu-bar apps",
   "origin": "Chat",
   "host": "studio-mac",
   "state": "committed",
   "started": "2026-11-03T09:12:30",
   "updated": "2026-11-03T09:58:04",
   "summary": "Brief saved: Onboarding patterns (12 sources)",
   "attempt": 1,
   "receipt": "rcpt-7f3a"
  },
  {
   "run_id": "r6",
   "familiar": "Astra",
   "workspace": "wand-onboarding",
   "title": "Draft reply to a beta tester",
   "origin": "Chat",
   "host": "studio-mac",
   "state": "rejected",
   "started": "2026-11-03T08:21:00",
   "updated": "2026-11-03T08:30:15",
   "summary": "You declined the send at 8:30",
   "attempt": 1,
   "receipt": ""
  },
  {
   "run_id": "r5",
   "familiar": "Cody",
   "workspace": "wand",
   "title": "Fix Shelf scroll regression",
   "origin": "Modex",
   "host": "studio-mac",
   "state": "blocked",
   "started": "2026-11-03T09:40:00",
   "updated": "2026-11-03T09:52:10",
   "summary": "Ward: must ask before editing src/shelf/*",
   "attempt": 2,
   "receipt": ""
  },
  {
   "run_id": "r7",
   "familiar": "Echo",
   "workspace": "wand-onboarding",
   "title": "Send beta update to testers",
   "origin": "Communication",
   "host": "studio-mac",
   "state": "committed",
   "started": "2026-11-03T08:05:00",
   "updated": "2026-11-03T08:12:30",
   "summary": "Sent to 14 testers after your approval",
   "attempt": 1,
   "receipt": "rcpt-5d12"
  }
 ],
 "steps": [
  {
   "step_id": "r1-1",
   "run_id": "r1",
   "seq": 1,
   "kind": "step",
   "label": "Planned 4 research questions",
   "detail": "Scope: first-run flows in macOS menu-bar utilities",
   "at": "2026-11-03T09:12:41",
   "source": "Astra plan"
  },
  {
   "step_id": "r1-2",
   "run_id": "r1",
   "seq": 2,
   "kind": "tool",
   "label": "Web search \u00d79, fetched 14 pages",
   "detail": "12 kept, 2 discarded as duplicates",
   "at": "2026-11-03T09:31:10",
   "source": "Research tools"
  },
  {
   "step_id": "r1-3",
   "run_id": "r1",
   "seq": 3,
   "kind": "step",
   "label": "Drafted synthesis",
   "detail": "5 patterns, each with cited sources",
   "at": "2026-11-03T09:54:22",
   "source": "Astra"
  },
  {
   "step_id": "r1-4",
   "run_id": "r1",
   "seq": 4,
   "kind": "outcome",
   "label": "Artifact written: Onboarding patterns",
   "detail": "Opens in Research",
   "at": "2026-11-03T09:58:01",
   "source": "Research"
  },
  {
   "step_id": "r1-5",
   "run_id": "r1",
   "seq": 5,
   "kind": "receipt",
   "label": "Committed by Coven core",
   "detail": "rcpt-7f3a",
   "at": "2026-11-03T09:58:04",
   "source": "Coven core \u00b7 studio-mac"
  },
  {
   "step_id": "r2-1",
   "run_id": "r2",
   "seq": 1,
   "kind": "step",
   "label": "Prepared branch and PR description",
   "detail": "Nothing written yet; this is a proposal",
   "at": "2026-11-03T10:14:10",
   "source": "Astra"
  },
  {
   "step_id": "r2-2",
   "run_id": "r2",
   "seq": 2,
   "kind": "blocker",
   "label": "Waiting for approval",
   "detail": "Ward rule: must ask before repo writes",
   "at": "2026-11-03T10:14:12",
   "source": "ward.toml"
  },
  {
   "step_id": "r3-1",
   "run_id": "r3",
   "seq": 1,
   "kind": "step",
   "label": "Collected 41 support threads",
   "detail": "From the Wand beta inbox, read-only",
   "at": "2026-11-03T10:22:30",
   "source": "Integrations"
  },
  {
   "step_id": "r3-2",
   "run_id": "r3",
   "seq": 2,
   "kind": "tool",
   "label": "Classified 41 threads",
   "detail": "Labels: setup, permissions, shortcuts, other",
   "at": "2026-11-03T10:28:02",
   "source": "Astra"
  },
  {
   "step_id": "r3-3",
   "run_id": "r3",
   "seq": 3,
   "kind": "step",
   "label": "Clustering into themes",
   "detail": "In progress",
   "at": "2026-11-03T10:31:40",
   "source": "Astra"
  },
  {
   "step_id": "r4-1",
   "run_id": "r4",
   "seq": 1,
   "kind": "tool",
   "label": "Re-fetched 12 sources",
   "detail": "Attempt 1",
   "at": "2026-11-03T08:46:20",
   "source": "Research tools"
  },
  {
   "step_id": "r4-2",
   "run_id": "r4",
   "seq": 2,
   "kind": "blocker",
   "label": "Core stopped at 8:46:51",
   "detail": "Run was mid-write when the core restarted",
   "at": "2026-11-03T08:46:51",
   "source": "Coven core \u00b7 studio-mac"
  },
  {
   "step_id": "r4-3",
   "run_id": "r4",
   "seq": 3,
   "kind": "outcome",
   "label": "No receipt found after recovery",
   "detail": "Coven cannot confirm the source list was saved. Retry or inspect.",
   "at": "2026-11-03T08:47:31",
   "source": "Recovery"
  },
  {
   "step_id": "r6-1",
   "run_id": "r6",
   "seq": 1,
   "kind": "step",
   "label": "Drafted reply",
   "detail": "Proposal only",
   "at": "2026-11-03T08:22:10",
   "source": "Astra"
  },
  {
   "step_id": "r6-2",
   "run_id": "r6",
   "seq": 2,
   "kind": "outcome",
   "label": "Send declined by you",
   "detail": "Nothing was sent",
   "at": "2026-11-03T08:30:15",
   "source": "Coven core \u00b7 studio-mac"
  },
  {
   "step_id": "r5-1",
   "run_id": "r5",
   "seq": 1,
   "kind": "step",
   "label": "Reproduced regression",
   "detail": "Attempt 2",
   "at": "2026-11-03T09:48:00",
   "source": "Cody"
  },
  {
   "step_id": "r5-2",
   "run_id": "r5",
   "seq": 2,
   "kind": "blocker",
   "label": "Needs an editable-path grant",
   "detail": "src/shelf/* is must-ask",
   "at": "2026-11-03T09:52:10",
   "source": "ward.toml"
  },
  {
   "step_id": "r7-1",
   "run_id": "r7",
   "seq": 1,
   "kind": "step",
   "label": "Drafted update",
   "detail": "From the brief's top findings",
   "at": "2026-11-03T08:06:10",
   "source": "Echo"
  },
  {
   "step_id": "r7-2",
   "run_id": "r7",
   "seq": 2,
   "kind": "outcome",
   "label": "Sent to 14 testers",
   "detail": "Approved by you at 8:11",
   "at": "2026-11-03T08:12:28",
   "source": "Communication"
  },
  {
   "step_id": "r7-3",
   "run_id": "r7",
   "seq": 3,
   "kind": "receipt",
   "label": "Committed by Coven core",
   "detail": "rcpt-5d12",
   "at": "2026-11-03T08:12:30",
   "source": "Coven core \u00b7 studio-mac"
  }
 ],
 "approvals": [
  {
   "approval_id": "a1",
   "run_id": "r2",
   "familiar": "Astra",
   "action": "Create a branch and open a draft pull request",
   "target": "OpenCoven/docs, branch astra/wand-onboarding",
   "host": "Coven core on studio-mac",
   "scope": "Write repository contents on this one branch; no merge, no other branches",
   "requested": "2026-11-03T10:14:12",
   "expires": "2026-11-03T10:44:12",
   "consequence": "Creates a draft PR that people in the org can see. You can undo it by closing the PR. Nothing is merged.",
   "reversible": "Yes, by closing the PR",
   "rule": "ward.toml: must ask before repo writes"
  }
 ],
 "journey": [
  {
   "beat": 1,
   "time": "2026-11-03T09:12:30",
   "state": "running",
   "row": "Compare onboarding in menu-bar apps",
   "detail": "Started from Chat \u00b7 step 1 of ~4",
   "freshness": "Live",
   "receipt": ""
  },
  {
   "beat": 2,
   "time": "2026-11-03T09:58:04",
   "state": "committed",
   "row": "Compare onboarding in menu-bar apps",
   "detail": "Artifact: Onboarding patterns \u00b7 Open in Research",
   "freshness": "Live",
   "receipt": "rcpt-7f3a"
  },
  {
   "beat": 3,
   "time": "2026-11-03T10:14:12",
   "state": "awaiting_approval",
   "row": "Publish brief as a draft PR",
   "detail": "Needs your decision \u00b7 expires 10:44",
   "freshness": "Live",
   "receipt": ""
  },
  {
   "beat": 4,
   "time": "2026-11-03T10:16:02",
   "state": "running",
   "row": "Publish brief as a draft PR",
   "detail": "You approved at 10:16 \u00b7 Coven is applying it \u00b7 not done yet",
   "freshness": "Live",
   "receipt": ""
  },
  {
   "beat": 5,
   "time": "2026-11-03T10:16:40",
   "state": "committed",
   "row": "Publish brief as a draft PR",
   "detail": "Draft PR opened on astra/wand-onboarding",
   "freshness": "Live",
   "receipt": "rcpt-81c0"
  },
  {
   "beat": 6,
   "time": "2026-11-03T11:02:15",
   "state": "reconnecting",
   "row": "Summarize Wand support threads",
   "detail": "Last known: clustering themes",
   "freshness": "Stale since 11:02",
   "receipt": ""
  },
  {
   "beat": 7,
   "time": "2026-11-03T11:05:48",
   "state": "reconciling",
   "row": "Summarize Wand support threads",
   "detail": "Core restarted at 11:04 \u00b7 checking 2 runs against receipts",
   "freshness": "Reconciling",
   "receipt": ""
  },
  {
   "beat": 8,
   "time": "2026-11-03T11:20:00",
   "state": "running",
   "row": "Add onboarding checklist to Wand",
   "detail": "Handed to Modex \u00b7 Coven-managed \u00b7 observed here",
   "freshness": "Live",
   "receipt": ""
  }
 ],
 "connections": [
  {
   "name": "Cave on this Mac",
   "kind": "Client",
   "scope": "Observe; submit supported decisions",
   "last_seen": "2026-11-03T10:31:40",
   "status": "Active"
  },
  {
   "name": "Wand menu bar",
   "kind": "Client",
   "scope": "Capture; ask a familiar",
   "last_seen": "2026-11-03T10:05:12",
   "status": "Active"
  },
  {
   "name": "Phone companion",
   "kind": "Device",
   "scope": "Inspect; decide supported approvals",
   "last_seen": "2026-11-03T08:02:44",
   "status": "Expires in 3 days"
  },
  {
   "name": "GitHub \u00b7 OpenCoven",
   "kind": "Integration",
   "scope": "Read repos; writes need approval",
   "last_seen": "2026-11-03T10:16:40",
   "status": "Active"
  },
  {
   "name": "Wand beta inbox",
   "kind": "Integration",
   "scope": "Read-only",
   "last_seen": "2026-11-03T10:22:30",
   "status": "Active"
  }
 ],
 "reliability": [
  {
   "event_id": "e5",
   "at": "2026-11-03T08:47:31",
   "kind": "Recovery",
   "event": "Recovery finished",
   "detail": "3 runs confirmed from receipts; 1 outcome unknown",
   "outcome": "Needs a look"
  },
  {
   "event_id": "e4",
   "at": "2026-11-03T08:47:20",
   "kind": "Core",
   "event": "Core started",
   "detail": "studio-mac; client and core versions compatible",
   "outcome": "OK"
  },
  {
   "event_id": "e3",
   "at": "2026-11-03T08:46:51",
   "kind": "Core",
   "event": "Core stopped",
   "detail": "Restart requested for an update",
   "outcome": "Expected"
  },
  {
   "event_id": "e2",
   "at": "2026-11-03T02:00:12",
   "kind": "Backup",
   "event": "Nightly backup",
   "detail": "Store snapshot written and verified",
   "outcome": "OK"
  },
  {
   "event_id": "e1",
   "at": "2026-11-03T02:00:00",
   "kind": "Storage",
   "event": "Storage check",
   "detail": "Store integrity check passed",
   "outcome": "OK"
  }
 ],
 "continuity": [
  {
   "item_id": "rev14",
   "kind": "Identity revision",
   "at": "2026-10-21T16:10:00",
   "change": "Ward: added must-ask before repo writes",
   "provenance": "Edited by Val in ward.toml",
   "certainty": "Recorded"
  },
  {
   "item_id": "rev13",
   "kind": "Identity revision",
   "at": "2026-10-02T12:00:00",
   "change": "Model changed for Astra",
   "provenance": "Changed by Val in settings",
   "certainty": "Recorded; behavior may differ from before"
  },
  {
   "item_id": "m1",
   "kind": "Memory",
   "at": "2026-09-30T14:22:00",
   "change": "Prefers primary sources over summaries",
   "provenance": "Said by Val in Chat; confirmed",
   "certainty": "Confirmed"
  },
  {
   "item_id": "m2",
   "kind": "Memory",
   "at": "2026-10-28T09:05:00",
   "change": "Wand targets recent macOS versions",
   "provenance": "Read from repo README by Astra",
   "certainty": "Unconfirmed: inferred"
  }
 ]
};
