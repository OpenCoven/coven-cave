# Markdown parser compatibility patch

`@create-markdown/core@2.0.3` recognizes intraword underscores as emphasis, dropping characters from identifiers such as `MAX_RETRY_COUNT` (Cave #6391). The pinned patch adds underscore opening/closing delimiter boundary checks at `matchEmphasis` in both published entry points. It follows the Unicode whitespace and punctuation flanking rules in [CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/#emphasis-and-strong-emphasis); it does not claim full CommonMark conformance for this parser.

Keeping the correction in the parser avoids rewriting stored text, code fences, inline code or link destinations, and covers shared chat/MarkdownBlock, document reader, table-cell and iOS bundle consumers. Asterisk behavior and the package's existing delimiter matching algorithm are retained. Remove this patch when a reviewed upstream version provides the same correction and passes the rendered-output and streaming/reload/Copy regressions. No upstream publication is part of this repair.

The patch was registered with `pnpm patch` / `pnpm patch-commit`. The lockfile adds the patch SHA-256 and the patched core snapshot while retaining every existing registry resolution and integrity value. A frozen install must apply the patch successfully; `src/lib/markdown-underscore.test.ts` exercises both ESM and CommonJS entry points.

# Next.js live-reload reconnect patch

In `next@16.4.5`, a development page that becomes visible, or comes back online, while its live-reload socket is still connecting reconnects about once a second for as long as it stays open ([vercel/next.js#98212](https://github.com/vercel/next.js/issues/98212)). The replaced socket's close handler schedules another connection, which replaces the next socket. Turbopack keeps about 1.4 MB for each reconnect, so one such tab can take a development server past 100 GB in a day (Cave #7233).

The pinned patch changes only the development client, in both the CommonJS and ES module builds of `client/dev/hot-reloader/app/web-socket.js`. It detaches a socket's handlers before replacing it, cancels any pending retry, and leaves a socket that is still connecting alone. Real disconnects still retry. Production builds don't include this file.

Next 16.5.3 and 16.6.0-canary.35 still have the fault. When upgrading Next, recreate the patch for the new version, or remove it once upstream ships the correction. `scripts/next-hmr-reconnect.test.mjs` runs the installed client and fails if the loop returns.
