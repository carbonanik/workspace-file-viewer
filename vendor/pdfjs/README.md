# PDF.js full viewer

Source: https://github.com/mozilla/pdf.js/releases/tag/v5.7.284

Archive: `pdfjs-5.7.284-legacy-dist.zip`

SHA-256: `b1edded128a7e50e7818bfe16564eb4012dd3f13f2847f9f94100c96567afbcc`

`web/viewer.html`, `web/viewer.mjs`, and `web/viewer.css` are locally trimmed
from Mozilla's release to remove PDF rotation, cursor, scroll/spread layout,
annotation-editing toolbar controls, their toolbar event wiring, and related
styles. The remaining viewer files and `web/images/` and `web/locale/` are from
the release. The sample PDF is intentionally excluded. The Apache-2.0 license
is in `LICENSE`; file-level notices are preserved. The matching API, worker,
cmaps, fonts, ICC profiles and WASM decoders come from the pinned `pdfjs-dist`
npm dependency at build time.

`src/core/html.ts` uses the upstream body and supplies a VS Code-specific head.
`src/webview/pdf.ts` bridges the viewer to VS Code and retains a real blob
worker. No runtime CDN or external viewer dependency is used.

The feature comparison and host integration were informed by
https://github.com/tomoki1207/vscode-pdfviewer (MIT; notice retained in
`../vscode-pdfviewer-LICENSE`). This project uses Mozilla's matching 5.7.284
viewer instead of that extension's PDF.js 3.1.81 and does not reuse its private
PDF.js document-field or reset-method patches.

When upgrading, replace these files from the matching legacy distribution,
reapply the local viewer UI trim, update the exact npm pin and the version guard
in `esbuild.mjs`, update the archive hash, then run type checks, tests, packaging
and a VS Code F5 check. In particular, verify the retained viewer's DOM
identifiers and `webviewerloaded`, `documentinit`, view-state, download-manager
and views-manager integration.
