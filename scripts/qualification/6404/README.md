# Stage A package qualification for #6404

Val approved one local Coven daemon for Chat and Cave. Research uses Cave's existing host contract. The shared record must identify its producer/store, runtime session, daemon-issued familiar root and the exact revision recorded for that session. Keep the current ledger head separate. A session without a verifiable retained binding stays unbound.

The candidate uses an isolated macOS arm64 account with synthetic data, Coven 0.5.3, Coven Code 0.9.4, Chat 0.1.12, Cave 0.5.28 and Research 0.2.6. The two private SDK tarballs come from Cave's tagged vendor directory.

Place the seven named archives in one directory. From this directory, check the input bytes and run the checker tests with Python 3.

```sh
python3 preflight.py /path/to/archives
python3 -m unittest -v
```

The checker returns zero when every archive matches its SHA-256 pin and the current Python process reports Darwin arm64. Installed executable identity, Research capability and runtime behavior need separate observations.

On the qualification host, verify that packaged Chat and Cave read the same historical binding, that an R1 session remains R1 after R2 is adopted, and that a different store reusing the alias is refused. Revoke one client, reconnect both, and verify the control retains only its authorized read scope. Repeat after a disconnect, a peer/store change and a cursor invalidation requiring a fresh snapshot. A Cave credential-store test covers only the Cave credential boundary.

The production ordinary-chat admission path and its outstanding owner decisions are tracked in [Coven #1137](https://github.com/OpenCoven/coven/issues/1137). Record installed observations on [Cave #6404](https://github.com/OpenCoven/coven-cave/issues/6404). Stage B requires separate command, containment, receipt and recovery qualification.

## Sources for the archive pins

[Chat](https://github.com/OpenCoven/chat/releases/tag/v0.1.12) · [Cave](https://github.com/OpenCoven/coven-cave/releases/tag/v0.5.28) · [Coven](https://github.com/OpenCoven/coven/releases/tag/v0.5.3) · [Coven Code](https://github.com/OpenCoven/coven-code/releases/tag/v0.9.4) · [Research](https://github.com/OpenCoven/research/releases/tag/v0.2.6) · [SDK provenance](https://github.com/OpenCoven/coven-cave/blob/v0.5.28/vendor/opencoven-sdk/provenance.json)
