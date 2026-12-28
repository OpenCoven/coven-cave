# Tool result cards

Val approved this direction on 28 December 2026. Canonical work: OpenCoven/coven-cave#7260.

## Outcome

Opening a tool call answers "what came back?" first. A reply such as `{"content":[{"type":"text","text":"Completion summary received."}]}` reads as that sentence.

## Approach

`src/lib/tool-result.ts` turns a result into typed blocks. `src/components/chat-tool-card.tsx` draws each block with Cave tokens and the shared OpenCoven UI components. Cave picks the block from the shape of the data.

Two other ways were set aside. Restyling the old layout would leave the JSON in place. Letting a tool describe its own card would let it imitate a status or an approval.

## Rules

- **Order:** result, request, then Details. Edit cards show the diff first.
- **Details** is closed. It holds who reported the call, the runtime's own tool name, whether provider data was hidden, and `APPROVAL_NOT_SHOWN`.
- **Nothing is dropped silently.** Extra wrapper fields show as fields, and Raw shows the saved text unchanged.
- **Unwrapping** happens only when every item in a tool's content list is text.
- **Links** open only for `http` and `https`, and always show their full address. File paths open only when absolute, with a project open.
- **Previews** on closed rows cover short results and failure reasons. They skip outputs over 8,000 characters, because a long chat holds thousands of rows.
- **Tables** need two or more records and show at most six columns that hold short values. The card says how many fields are only in Raw.
- **Commands** show what ran, its exit code and what it printed. The runtime's exit line is read only where the runtime writes it. A row the runtime calls a success still says when its command exited with an error.
- **Failures** longer than three lines lead with the line that says why, and the log opens there. Cave guesses nothing when no line does.
- **Pictures** come from whole inline data or from the open project through `/api/project-file`. Cave never loads a picture from a web address a tool returned, because loading it would tell that site.
- **Cut results** say that only their start was saved.
- **Bodies mount on first open** (#5572), and omitted output still loads on open (#5581).
- **Statuses** keep their exact words (#7104). The icon is decoration.

## Delivery

1. The card layout, value types, names, preview, Details, Raw switch and loading state.
2. Table, terminal, error, file and media blocks, added to the same block type.

Out of scope: the native iPhone app, and approval or change receipts (#5765).
