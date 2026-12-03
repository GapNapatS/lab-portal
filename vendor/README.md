# vendor/ — third-party code served from this site, never from a CDN (security fix 6, 3 Dec 2026)

| File | Package | Source |
|---|---|---|
| supabase-2.120.0.min.js | @supabase/supabase-js 2.120.0 (dist/umd/supabase.js) | `npm pack @supabase/supabase-js@2.120.0` |
| pdf-3.11.174.min.js, pdf.worker-3.11.174.min.js | pdfjs-dist 3.11.174 (build/) | `npm pack pdfjs-dist@3.11.174` |
| pdf-lib-1.17.1.min.js | pdf-lib 1.17.1 (dist/) | `npm pack pdf-lib@1.17.1` |

`SHA256SUMS` records the hashes; `tests/front.test.js` fails if a file changes. To upgrade: pack the new version in an empty folder, copy the file here with its new version in the name, re-run `sha256sum *.js > SHA256SUMS`, update app.js/index.html, run the tests and check the page signed out in a browser console for CSP errors.
pdf.js stays on 3.x (last 3.x release; 4.x is module-only and changes the loading code). CVE-2024-4367 is closed by `isEvalSupported:false` and `enableXfa:false` in app.js; plan a move to 4.x with the signing flow tested on a real signature.

Added 3 Dec 2026 for Fill & Sign (row 12b): `fontkit-1.1.1.umd.min.js` (@pdf-lib/fontkit 1.1.1, MIT licence, dist/fontkit.umd.min.js; lets pdf-lib embed a font file), `Sarabun-Regular.ttf` + `Sarabun-OFL.txt` (Sarabun, Google Fonts `ofl/sarabun`, SIL Open Font License 1.1: free to embed in PDFs and serve; Thai + Latin, used for every text box).
