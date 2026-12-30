// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readChatViewSource } from "../../components/chat-view/chat-view-source.ts";

const helper = await readFile(
  new URL("../../lib/server/project-permission-requests.ts", import.meta.url),
  "utf8",
);
const proxy = await readFile(new URL("../../proxy.ts", import.meta.url), "utf8");
const proxyHelpers = await readFile(new URL("../../proxy-helpers.ts", import.meta.url), "utf8");
const projectFile = await readFile(new URL("./project-file/route.ts", import.meta.url), "utf8");
const projectTree = await readFile(new URL("./project-tree/route.ts", import.meta.url), "utf8");
const projectFiles = await readFile(new URL("./project/files/route.ts", import.meta.url), "utf8");
const projectSearch = await readFile(new URL("./project/search/route.ts", import.meta.url), "utf8");
const projectTreeClient = await readFile(
  new URL("../../components/project-tree.tsx", import.meta.url),
  "utf8",
);
const chatView = readChatViewSource();

assert.match(
  helper,
  /import \{[\s\S]*ProjectAccessDeniedError,[\s\S]*assertProjectAccess,[\s\S]*\} from "@\/lib\/project-permissions";/,
  "project API request helper should use the shared project-permission chokepoint",
);
assert.match(
  helper,
  /export async function assertProjectApiAccess\([\s\S]*familiarId[\s\S]*projectRootForPath[\s\S]*await assertProjectAccess\(\{ familiarId \}, project\.id, surface\)/,
  "project API request helper should resolve a registered project from the requested path/root and assert access",
);
assert.doesNotMatch(
  helper,
  /bootstrapConfiguredFamiliarProjectGrants/,
  "project API request helper must not auto-grant configured familiars before enforcing access",
);
assert.match(
  helper,
  /ProjectAccessDeniedError\("missing familiarId for project access"\)/,
  "project API request helper should fail closed when no familiarId is supplied",
);
assert.match(
  proxyHelpers,
  /export const MOBILE_ACCESS_HEADER = "x-coven-cave-mobile-access";/,
  "proxy helpers should define the private verified-mobile request marker",
);
assert.match(
  proxy,
  /requestHeaders\.delete\(MOBILE_ACCESS_HEADER\)[\s\S]*if \(mobileAccessAuthenticated\) requestHeaders\.set\(MOBILE_ACCESS_HEADER, "1"\)/,
  "proxy should strip client-supplied mobile markers and set one only after verifying the mobile access credential",
);
assert.match(
  helper,
  /const MOBILE_READ_FALLBACK_SURFACES:[\s\S]*"file-browse",[\s\S]*"file-read",[\s\S]*"project-api",/,
  "project API helper should only map verified mobile read-capable fallbacks to the mobile audit/check surface",
);
assert.match(
  helper,
  /req\.headers\.get\(MOBILE_ACCESS_HEADER\) === "1" &&[\s\S]*MOBILE_READ_FALLBACK_SURFACES\.has\(fallback\)[\s\S]*return "mobile"/,
  "project API helper should preserve write-capable fallback surfaces for verified mobile requests",
);
assert.doesNotMatch(
  helper,
  /MOBILE_READ_FALLBACK_SURFACES:[\s\S]*"file-write"/,
  "mobile project API writes must keep the file-write surface so read-only grants cannot mutate files",
);

for (const [name, source] of [
  ["project-file", projectFile],
  ["project-tree", projectTree],
  ["project/files", projectFiles],
  ["project/search", projectSearch],
] as const) {
  assert.match(
    source,
    /assertProjectApiAccess/,
    `${name} route should call the shared project API permission helper before project filesystem work`,
  );
}

assert.match(
  projectFile,
  /surface: projectPermissionSurfaceForRequest\(req, "file-read"\)/,
  "project-file GET should audit file reads",
);
assert.match(
  projectFile,
  /surface: projectPermissionSurfaceForRequest\(req, "file-write"\)/,
  "project-file POST should audit file writes",
);
assert.match(
  projectTree,
  /surface: projectPermissionSurfaceForRequest\(req, "file-browse"\)/,
  "project-tree GET should audit browsing",
);
assert.match(
  projectTree,
  /projectPermissionSurfaceForRequest\(req, "file-write"\)/,
  "project-tree POST moves should audit writes",
);
assert.match(
  projectFiles,
  /surface: projectPermissionSurfaceForRequest\(req, "project-api"\)/,
  "project files index should audit project API access",
);
assert.match(
  projectSearch,
  /surface: projectPermissionSurfaceForRequest\(req, "project-api"\)/,
  "project search should audit project API access",
);

for (const [name, source] of [
  ["project-file", projectFile],
  ["project-tree", projectTree],
  ["project/files", projectFiles],
  ["project/search", projectSearch],
] as const) {
  assert.match(
    source,
    /surface: projectPermissionSurfaceForRequest\(req, /,
    `${name} should use the verified mobile marker to audit mobile project access without bypassing the grant check`,
  );
}

assert.match(
  projectTreeClient,
  /familiarId\?: string/,
  "ProjectTree should accept familiarId so browse and move calls can be scoped",
);
assert.match(
  projectTreeClient,
  /new URLSearchParams\(\{ root: dirPath, depth: String\(depth\), familiarId \}\)/,
  "ProjectTree fetches should include familiarId",
);
assert.match(
  projectTreeClient,
  /JSON\.stringify\(\{ from, toDir, familiarId \}\)/,
  "ProjectTree move requests should include familiarId",
);
assert.match(
  chatView,
  /useChatProjectFileIndex\(mentionToken \? mentionRoot : null, familiarId\)/,
  "chat mention file index should pass the active familiarId to the loader",
);
assert.match(
  chatView,
  /useChatMentions\(\{\s*familiarId:\s*familiar\.id,/,
  "chat view should wire the active familiar.id into useChatMentions",
);
const chatFileIndex = await readFile(new URL("../../lib/use-chat-project-file-index.ts", import.meta.url), "utf8");
assert.match(
  chatFileIndex,
  /const params = new URLSearchParams\(\{ root, familiarId \}\);\s*void fetch\(`\/api\/project\/files\?\$\{params\}`/,
  "the file-index request must carry the familiarId through to the project permission check",
);

console.log("project-permission-routes.test.ts: ok");
