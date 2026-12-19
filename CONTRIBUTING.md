# Contributing to Workspace File Viewer

## Prerequisites

- **Node.js 22.13+** (required for `node:sqlite` in SQLite tests)
- **npm**
- **VS Code 1.96+**

## Development Setup

```bash
npm install
npm run check
npm test
npm run build
```

Open this folder in VS Code and launch **Run and Debug → Run Workspace Viewer Extension** (`F5`) to test inside an Extension Development Host window.

## Local VSIX Packaging & Installation

```bash
./build.sh
./install.sh
```

- `build.sh` runs `npm ci` when `node_modules` is missing, checks TypeScript, and builds a `.vsix` archive.
- `install.sh` builds a fresh VSIX and installs it with `code --install-extension`. Extra arguments are forwarded, e.g. `./install.sh --profile "Development"`.
- To embed `resources/logo.png` in the packaged VSIX README, host it over HTTPS and pass `WORKSPACE_VIEWER_LOGO_URL=https://your-host.example/logo.png npm run package:vsix`.
- For pre-release packaging: `npm run package:vsix -- --pre-release`.

## Browser Regression Checks (Optional)

After `npm run build`, run the Playwright browser tests with Playwright and Chromium installed locally:

```bash
node test/docx-browser.cjs
node test/sqlite-browser.cjs
```

Set `PLAYWRIGHT_MODULE` and `CHROMIUM_EXECUTABLE` when pointing to existing local installations.

## Source Layout

```text
src/
  extension.ts          VS Code API, custom editor lifecycle, worker orchestration, and messages
  core/
    types.ts            Shared contracts and resource limits
    registry.ts         Extensible format adapter registry
    html.ts             Nonced CSP-protected webview shells
    spreadsheetStyles.ts Shared spreadsheet style, theme color, border, and number formatting helpers
    zipBudget.ts        Shared ZIP/OOXML entry and decompressed byte budget guards
    parseWorker.ts      Cancellable Node worker client for heavy format parsing
  adapters/
    index.ts            Lazy adapter registry
    worker.ts           Background worker entry point for spreadsheets and presentations
    pdf.ts              PDF routing (rendered via bundled PDF.js viewer)
    fonts.ts            TrueType sfnt header validation and binary transport
    ooxmlWorkbook.ts    Custom JSZip + fast-xml-parser .xlsx/.xlsm OOXML parser
    spreadsheets.ts     CSV/TSV, legacy .xls, and .xlsx/.xlsm orchestration
    documents.ts        DOCX package transport and PowerPoint re-export
    presentations.ts    OOXML PowerPoint scene parsing
    other.ts            ZIP, EML, ICS
    database.ts         SQLite descriptor adapter
  sqlite/
    snapshot.ts         Read-only temporary disk snapshot creation and WAL replay
    database.ts         Read-only SQLite query and export execution
    worker.ts           Dedicated SQLite worker thread
    client.ts           Worker lifecycle and temp directory ownership
    provider.ts         SQLite webview message host and size limit enforcement
  webview/
    main.ts             Shared preview host, loading/cancellation, delimited tables, archive/email/ICS
    sheet.ts            Interactive spreadsheet grid, formula bar, search, and export
    slides.ts           SVG slide renderer, thumbnails, notes, presentation mode, PNG export
    docx.ts             Sandboxed DOCX viewer, outline, comments, search, and tracked changes
    docxPackage.ts      In-memory DOCX style/field/relationship normalization
    sqlite.ts           Paginated SQLite browser, filters, cell inspector, and export
    font.ts             TrueType specimen and sample text controls
    pdf.ts              PDF.js viewer bridge
    styles.css          VS Code theme-aware styles
```

## Adding a Format

1. Create an `Adapter` exporting `extensions` and `parse` under `src/adapters/`.
2. Register it lazily in `src/adapters/index.ts`.
3. Add its extension patterns under `contributes.customEditors` and the Explorer `when` regex in `package.json`.
4. Reuse an existing preview kind or add a renderer in `src/webview/main.ts`.
5. Add unit tests under `test/` covering valid, malformed, empty, and oversized files.

## Release Checklist Before Publishing

See [MARKETPLACE_READINESS.md](MARKETPLACE_READINESS.md) for the release readiness audit, including security dependency updates (`xlsx`, `pdfjs-dist`, `exceljs` transitive audit), Marketplace publisher setup, public `test-file/` fixture sanitization, and cross-platform VS Code verification.
