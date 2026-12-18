# Project sources

**Project sources** are a shared knowledge base for one project. They live on
the project's **Sources** tab (Projects → a project → Sources) and reach only
the familiars that hold **Full** (write) access to that project.

| | Knowledge Vault | Project sources |
|---|---|---|
| Scope | global, or a familiar allow-list | one project |
| Who sees it | every familiar in scope | familiars with Full access to the project |
| Who adds to it | you | you, and familiars with Full access |
| Storage | `~/.coven/knowledge/<id>.md` | `<caveHome>/project-sources/<projectId>.json` |

Read access is not enough. A familiar with Read access, or no grant, cannot
read or add sources, and its chats never receive them. Access through an
access group counts the same way it does everywhere else: a familiar's level
is the most permissive of its own grant and its groups' grants.

## Sources

A source is a **note** (Markdown you write) or a **link** (an http or https
URL with an optional note on what it covers). Each one can be turned off
without removing it; turned-off sources stay on the tab and reach no familiar.
A project holds up to 200 sources, each up to 20,000 characters.

## How familiars receive them

When a chat runs in a project and the familiar's effective access to that
project is Full, `/api/chat/send` wraps the harness prompt with a
`<PROJECT_SOURCES>` block holding the enabled sources (bounded to about 8,000
characters, longest sources clipped first). The `enhance` utility lane skips
the block, the same way it skips the Knowledge Vault.

## API

All calls are desktop-local (`rejectNonLocalRequest`).

| Call | Who | Result |
|---|---|---|
| `GET /api/projects/<id>/sources` | you | every source |
| `GET /api/projects/<id>/sources?familiarId=<fid>` | a familiar with Full access | enabled sources |
| `POST /api/projects/<id>/sources` `{ kind, title, url?, body, familiarId? }` | you, or a familiar with Full access | the new source, credited to its author |
| `PATCH /api/projects/<id>/sources` `{ sourceId, ...fields }` | you only | the updated source |
| `DELETE /api/projects/<id>/sources?sourceId=<sid>` | you only | removed |

Each familiar call is checked and audited on the `project-sources` permission
surface, which requires `write`. A refusal returns `403` with code
`project_write_access_required`. Removing a project removes its sources.
