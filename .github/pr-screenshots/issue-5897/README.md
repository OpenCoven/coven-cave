# Access ledger acceptance sheets (#5897)

Captured on 24 October 2026 from a production build of main `8f26d0cf6`, with
synthetic fixtures only (`example.test`, `example.ts.net`, fixture IDs). Each
sheet shows Client access and Device access, which use `AccessLedger`, beside
Groups collapsed and expanded.

They record that acceptance run. The recheck below shows the panels after later changes.

| File | Appearance | Viewport | SHA-256 |
| --- | --- | --- | --- |
| `side-by-side-dark-1440.png` | Coven dark | 1440 px | `e4c0344a0ab86de8dc0099bf7adb637cf192ead4f5c72bb3a95bc37587279107` |
| `side-by-side-light-1440.png` | Coven light | 1440 px | `843e774b749ea51beb52dffd88cc3e4b24b28843da7f2bf98fb32c67f3a9c9d4` |
| `side-by-side-dark-720.png` | Coven dark | 720 px | `73591ded2273a6e609aa6360d38961614c82eb54594eb8bee3aa16d7229091ac` |
| `side-by-side-light-720.png` | Coven light | 720 px | `cf4df81f81f709de3610b71afb7c5c83042528778e421e7aa647dfdd5df1beda` |
| `side-by-side-dark-520.png` | Coven dark | 520 px | `01a528ab85bf1d74ea0ca4b7bc25313fad3e7417e4a00b0832b9302836942d8e` |
| `side-by-side-light-520.png` | Coven light | 520 px | `64f590bba00485f4cf893eae4739945af272485b58f694bf7cf1a74d1bfde1ce` |

Check them with `shasum -a 256 *.png` in this directory.

## Recheck on 6 December 2026

The same capture harness was rerun against a production build of main
`c7742c5aa` plus this change (a code comment and these files), again with
synthetic fixtures. All 40 frames passed (24 Coven, 16 Tide), and the Groups
load-error and Retry check passed 4 of 4. The harness needed one update: it now
suppresses the first-use Workspace setup dialog, as the Playwright specs do.

Two narrow sheets from that run show the panels as they are now:

| File | Appearance | Viewport | SHA-256 |
| --- | --- | --- | --- |
| `side-by-side-dark-520-20261206.png` | Coven dark | 520 px | `5468f309ee458382aeb460e93883cd50c0ab42211bd10e202ea672af7234d95f` |
| `side-by-side-light-520-20261206.png` | Coven light | 520 px | `7a59e57fbf602bb30d6fa3a42e4a011e33a26dcf051f2ec1b47762d5b1f43444` |
