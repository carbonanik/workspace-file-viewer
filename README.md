<p align="center">
  <img src="resources/logo.png" alt="Workspace File Viewer logo" width="420">
</p>

# Workspace File Viewer — VS Code extension MVP

A modular, **read-only** VS Code file previewer for office documents, spreadsheets, presentations, PDFs, TrueType fonts, ZIP archives, email, calendars, and SQLite databases.

## Supported formats (implemented)

| File types | Preview | Limitations |
|---|---|---|
| `.pdf` | Full PDF.js viewer: search, text selection, thumbnails, outline, attachments, layers, forms, annotations, zoom, rotation and page layouts | Source stays unchanged; save forms/annotations to a copy. Printing/fullscreen depend on the VS Code host |
| `.ttf` | Editable sample text, size control (12–120 px), character samples, and specimens at seven sizes | Browser-supported TrueType fonts only; no glyph map or font editing |
| `.csv`, `.tsv` | Grid, sheet search | Preview capped, delimiter/data typing basic |
| `.xlsx`, `.xls`, `.xlsm` | Sheet grid | Cell values only; no charts/formatting; macros never run |
| `.docx` | Styled pages, images, tables, headers/footers, notes, outline, search, comments and tracked-change display | Uses document page breaks; automatic Word pagination is unavailable |
| `.pptx`, `.ppsx`, `.pptm`, `.ppsm`, `.potx`, `.potm` | Visual slides, thumbnails, search, zoom/pan, notes and PNG export | Best-effort OOXML rendering; advanced content may be approximated |
| `.zip` | Archive file listing | No extraction; does not support `.rar` or `.7z` yet |
| `.eml` | Headers and plain text body | Embedded HTML and attachments are not opened |
| `.ics` | Calendar event list | No recurring-event expansion / timezone conversion |
| `.sqlite`, `.sqlite3`, `.db` | Database table/rows | Only valid SQLite files; capped number of tables/rows |

**Not implemented:** `.doc`, `.ppt`, `.rar`, `.7z`, `.msg`, `.xlsb` and proprietary formats. Do not claim those are supported until parsers have been added.

## Get started

Requires **Node.js 22.13+**, **npm**, and **VS Code 1.96+**.

```bash
npm install
npm run check
npm test
npm run build
```

Open this folder in VS Code, select **Run and Debug → Run Workspace Viewer Extension** (F5), then in the new Extension Development Host window, open a supported file to preview it. You can also right-click a supported file → **Workspace Viewer: Open Preview**, or choose **Reopen Editor With… → Workspace File Viewer**. Only the formats listed above are supported.

Build a VSIX for local installation:

```bash
./build.sh
./install.sh
```

`build.sh` installs dependencies with `npm ci` when `node_modules` is missing, checks TypeScript, and packages the extension. `install.sh` builds a fresh VSIX and installs it using the `code` command. Both scripts work from any directory. Extra install arguments are forwarded to VS Code, for example `./install.sh --profile "Development"`.

Set a real, unique `publisher` in `package.json` before publishing to the Marketplace.

The extension icon is a 256 × 256 PNG with a centered mark and a 24 px transparent margin on each side. Editor tabs and commands use a separate 32 × 32 PNG sized for small controls. These are exports of the supplied artwork.

VS Code's extension details page requires HTTPS images; it cannot display the relative logo path used by this source README. To include the full logo in the installed extension's details, host `resources/logo.png` at a public HTTPS URL and package with:

```bash
WORKSPACE_VIEWER_LOGO_URL=https://your-host.example/logo.png npm run package:vsix
```

Packaging generates a separate README for the VSIX. Until a logo URL is configured, that README omits the banner to prevent a broken image. The source README keeps its local logo.

## Source layout

```text
src/
  extension.ts          VS Code API, custom editor lifecycle and messages
  core/
    types.ts            Shared contracts and resource limits
    registry.ts         Extensible format adapter registry
    html.ts             Nonced CSP-protected webview shell
  adapters/
    pdf.ts              PDF routing (viewer renders with PDF.js)
    fonts.ts            TrueType validation and local font data
    spreadsheets.ts     CSV/TSV, XLSX/XLS/XLSM
    documents.ts        DOCX package transport; PowerPoint adapter re-export
    presentations.ts    OOXML PowerPoint scene parsing
    other.ts            ZIP, EML, ICS
    database.ts         SQLite read-only in-memory tables
    index.ts            Register available formats
  webview/
    main.ts             Shared UI, search, grid and navigation
    font.ts             TrueType sample text and size previews
    slides.ts           SVG slides, thumbnails, notes and PNG export
    pdf.ts              Dedicated PDF.js viewer and loading timings
    styles.css          VS Code theme-compatible styles
```

## PDF viewer

The PDF preview embeds Mozilla's complete PDF.js 5.7.284 viewer, following the
approach used by [vscode-pdfviewer](https://github.com/tomoki1207/vscode-pdfviewer).
It includes:

- Selectable/copyable text and document search, with highlight all, case, whole-word and diacritic options.
- Continuous vertical, horizontal, wrapped and single-page scrolling; single, odd and even page spreads.
- Page entry, first/last/previous/next page, zoom controls, fit page/width, rotation, selection and hand tools.
- Thumbnails, document outline/bookmarks, embedded attachment export and optional-content layers.
- Password-protected PDFs, clickable links, document properties and multilingual viewer labels.
- Form filling, text/ink/highlight/image annotations, and Save Copy through VS Code's native save dialog. The original PDF cannot be overwritten by the viewer.
- PDF.js printing and presentation mode where the VS Code webview permits them.
- Automatic reload when the file changes, plus page, zoom, scroll, rotation, sidebar, cursor and layout restoration. Hidden tabs retain the running viewer.
- Open File, Reload PDF and Reopen as Text in the viewer's secondary menu.

Configure the initial view in VS Code settings:

```json
{
  "workspaceViewer.pdf.default.cursor": "select",
  "workspaceViewer.pdf.default.scale": "auto",
  "workspaceViewer.pdf.default.sidebar": false,
  "workspaceViewer.pdf.default.scrollMode": "vertical",
  "workspaceViewer.pdf.default.spreadMode": "none"
}
```

Scale accepts `auto`, `page-actual`, `page-fit`, `page-width`, or a positive
scale such as `1.25` for 125%. The cursor can be `select` or `hand`; scrolling
can be `vertical`, `horizontal`, `wrapped`, or `page`; spreads can be `none`,
`odd`, or `even`. Saved view state takes precedence when reloading a document.
PDF scripts and automatic AI model downloads are disabled. Passwords stay in
the viewer and are requested again after reloading an encrypted document.

The PDF integration and dependency provenance are documented in
`vendor/pdfjs/README.md`, with the upstream licenses retained in `vendor/` and
the installed VSIX.

## PowerPoint viewer

PowerPoint files now open as visual slides with backgrounds, formatted text,
common shapes, connectors, transformed groups, embedded raster pictures, tables
and basic cached charts. Use the thumbnail sidebar or arrow keys to navigate;
Home/End jumps to the first/last slide. Search filters slides by their text and
speaker notes. Notes and Text buttons expose the extracted content.

Click **Present** to show the current slide fullscreen. Use the on-screen arrows
or Left/Right arrow keys to navigate, and **Esc** or **Exit** to return. Slides
fit the screen while presenting; your normal zoom is restored on exit. If the
editor blocks native fullscreen, presentation mode fills the preview area.

Use Ctrl/Cmd+wheel or +/− to zoom, Ctrl/Cmd+0 or **Fit** to fit the slide, and
Shift+drag or middle-button drag to pan. **Save PNG** opens a native save dialog;
**Copy PNG** depends on the editor's clipboard permissions. Slide selection,
zoom and panel choices survive reload. Changes on disk refresh automatically;
disable with `"workspaceViewer.pptx.autoReload": false`.

Rendering is best-effort: embedded fonts, SmartArt, advanced/custom shapes,
SVG/EMF/WMF pictures, multimedia, animations and complex charts are unsupported
or approximated. Per-slide notices identify detected limitations. Macro-enabled
files are view-only, and encrypted/legacy `.ppt` files are unsupported.

See [the reference feature inventory, rendering analysis, implementation details
and limitations](docs/pptx-viewer-analysis.md).

## Add a new format

1. Create a module exporting an `Adapter` with `extensions` and `parse`.
2. Register it in `src/adapters/index.ts`.
3. Add its extension patterns under `contributes.customEditors[0].selector` in `package.json`.
4. Reuse existing preview kinds or add a new renderer in `src/webview/main.ts`.
5. Add tests with representative files (normal, malformed, empty, oversized).

## Security and quality caveats

- Files are read locally through `vscode.workspace.fs` (also supports remote/virtual providers that implement this API). No telemetry or uploads.
- Webview uses restrictive Content Security Policy and inserts untrusted text as **text nodes**; the PowerPoint viewer creates typed SVG elements with DOM APIs. Remote content in email is not rendered.
- Extension parses documents in the extension host. A crafted file or CPU-expensive parser can still hang the host; migrate high-risk parsers to cancellable isolated worker processes before wide distribution.
- Size cap defaults to 25 MB, rows to 1,500, ZIP entries to 2,000. Large data is deliberately truncated for preview.
- SQLite is opened in memory so writes do not modify the original file.
- PDFs load directly from a VS Code webview resource URL after the file size check; resource access is restricted to the PDF’s containing directory and bundled viewer assets. Other format parsers initialize only when used. PDF.js workers, character maps, fonts, and image decoders ship locally.
- PDF loading timings (`workerReadyMs`, `firstPageMs`, and `navigationToFirstPageMs`) appear in the webview developer console under `[Workspace Viewer PDF]`. Use **Developer: Open Webview Developer Tools** to inspect them. Worker and first-page timings start when opening the PDF; navigation timing starts at webview navigation. Extension activation is excluded. Matching PDF.js compatibility builds are used for the VS Code Chromium runtime. The worker is fetched into a JavaScript blob and must complete its ready handshake before PDF.js opens a document; `workerMode` should be `web-worker`. Format parsers ship in separate bundles to keep activation lightweight.
- Legacy XLS parsing is provided by `xlsx` 0.18.5. That package version has known advisories; **replace it with a maintained/audited parser before public release**. Do not open untrusted legacy `.xls` files with this prototype.
- `npm install`, `npm run check`, `npm test`, and manual F5 testing are required before distribution. No guarantee of pixel fidelity.

## Roadmap

Add advanced PowerPoint fidelity, automatic DOCX pagination, XLS spreadsheet formatting, additional archive decoders, media previews, virtualized rows, a reusable worker architecture, automated fixture tests, and VS Code Web extension support.

### DOCX viewer

DOCX files open in a read-only paginated viewer powered by `docx-preview` 0.4.1 and plain TypeScript. It includes page navigation, fit width/fit page and percentage zoom, search across formatted text, a heading outline, a comments panel, document properties, tracked-change display, save copy, and automatic reload when the file changes. Ctrl/Cmd+F opens search; Page Up/Down changes pages, and Home/End jumps to the first/last page when the document has focus.

Document CSS is isolated in a sandboxed frame. HTML altChunks, external media and unsafe links are disabled. The original document is never modified; compatibility fixes run on an in-memory copy. These fixes preserve paragraph style inheritance, map legacy symbol bullets to Unicode, fill PAGE/NUMPAGES fields with rendered page counts, and restore image descriptions. The package bundles no React runtime or font collection.

Pagination follows explicit page breaks, saved Word page-break markers and supported section settings. It does not reproduce Word’s automatic overflow pagination. Available system fonts and embedded document fonts affect wrapping. Complex fields, drawings, revision types and unsupported OOXML can differ from Word; the Show changes control uses docx-preview’s experimental insertion/deletion rendering. Comments are readable without editing or reply controls.

The DOCX browser regression check uses the sample `test-file/Viewer Styling and Images.docx`. After `npm run build`, run `node test/docx-browser.cjs` with Playwright and Chromium installed separately for development. If using existing installations, set `PLAYWRIGHT_MODULE` to the Playwright module path and `CHROMIUM_EXECUTABLE` to the browser executable. The check covers the five pages, image descriptions, typography, bullets, page fields, search across formatting runs, navigation, links, reload, comments, tracked changes, and malformed documents. These development tools are not shipped in the extension.
