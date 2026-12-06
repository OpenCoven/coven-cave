# Access ledger acceptance sheets (#5897)

Captured on 24 October 2026 from a production build of main `8f26d0cf6`, with
synthetic fixtures only (`example.test`, `example.ts.net`, fixture IDs). Each
sheet shows Client access and Device access, which use `AccessLedger`, beside
Groups collapsed and expanded.

They record that acceptance run. Later changes to these panels are not shown.

| File | Appearance | Viewport | SHA-256 |
| --- | --- | --- | --- |
| `side-by-side-dark-1440.png` | Coven dark | 1440 px | `e4c0344a0ab86de8dc0099bf7adb637cf192ead4f5c72bb3a95bc37587279107` |
| `side-by-side-light-1440.png` | Coven light | 1440 px | `843e774b749ea51beb52dffd88cc3e4b24b28843da7f2bf98fb32c67f3a9c9d4` |
| `side-by-side-dark-720.png` | Coven dark | 720 px | `73591ded2273a6e609aa6360d38961614c82eb54594eb8bee3aa16d7229091ac` |
| `side-by-side-light-720.png` | Coven light | 720 px | `cf4df81f81f709de3610b71afb7c5c83042528778e421e7aa647dfdd5df1beda` |
| `side-by-side-dark-520.png` | Coven dark | 520 px | `01a528ab85bf1d74ea0ca4b7bc25313fad3e7417e4a00b0832b9302836942d8e` |
| `side-by-side-light-520.png` | Coven light | 520 px | `64f590bba00485f4cf893eae4739945af272485b58f694bf7cf1a74d1bfde1ce` |

Check them with `shasum -a 256 *.png` in this directory.
