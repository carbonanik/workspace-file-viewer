# Workspace File Viewer — VS Code extension MVP

A modular, **read-only** VS Code file previewer for office documents, spreadsheets, presentations, PDFs, ZIP archives, email, calendars, and SQLite databases.

## Supported formats (implemented)

| File types | Preview | Limitations |
|---|---|---|
| `.pdf` | Page-by-page canvas render with zoom and navigation | No text selection or annotations yet |
| `.csv`, `.tsv` | Grid, sheet search | Preview capped, delimiter/data typing basic |
| `.xlsx`, `.xls`, `.xlsm` | Sheet grid | Cell values only; no charts/formatting; macros never run |
| `.docx` | Extracted document text | No exact layout or pictures |
| `.pptx` | Slide-by-slide extracted text | No slide artwork/layout |
| `.zip` | Archive file listing | No extraction; does not support `.rar` or `.7z` yet |
| `.eml` | Headers and plain text body | Embedded HTML and attachments are not opened |
| `.ics` | Calendar event list | No recurring-event expansion / timezone conversion |
| `.sqlite`, `.sqlite3`, `.db` | Database table/rows | Only valid SQLite files; capped number of tables/rows |

**Not implemented:** `.doc`, `.ppt`, `.rar`, `.7z`, `.msg`, `.xlsb` and proprietary formats. Do not claim those are supported until parsers have been added.

## Get started

Requires **Node.js 20+**, **npm**, and **VS Code 1.96+**.

```bash
npm install
npm run check
npm test
npm run build
```

Open this folder in VS Code, select **Run and Debug → Run Workspace Viewer Extension** (F5), then in the new Extension Development Host window, open a supported file to preview it. You can also right-click a supported file → **Workspace Viewer: Open Preview**, or choose **Reopen Editor With… → Workspace File Viewer**. Only the formats listed above are supported.

Build a VSIX for local installation:

```bash
npm run package:vsix
code --install-extension workspace-file-viewer-0.1.2.vsix
```

Set a real, unique `publisher` in `package.json` before publishing to the Marketplace.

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
    spreadsheets.ts     CSV/TSV, XLSX/XLS/XLSM
    documents.ts        DOCX text and PPTX text
    other.ts            ZIP, EML, ICS
    database.ts         SQLite read-only in-memory tables
    index.ts            Register available formats
  webview/
    main.ts             Shared UI, PDF.js renderer, search, grid and navigation
    styles.css          VS Code theme-compatible styles
```

## Add a new format

1. Create a module exporting an `Adapter` with `extensions` and `parse`.
2. Register it in `src/adapters/index.ts`.
3. Add its extension patterns under `contributes.customEditors[0].selector` in `package.json`.
4. Reuse existing preview kinds or add a new renderer in `src/webview/main.ts`.
5. Add tests with representative files (normal, malformed, empty, oversized).

## Security and quality caveats

- Files are read locally through `vscode.workspace.fs` (also supports remote/virtual providers that implement this API). No telemetry or uploads.
- Webview uses restrictive Content Security Policy and inserts all untrusted data as **text nodes**, not HTML. Remote content in email is not rendered.
- Extension parses documents in the extension host. A crafted file or CPU-expensive parser can still hang the host; migrate high-risk parsers to cancellable isolated worker processes before wide distribution.
- Size cap defaults to 25 MB, rows to 1,500, ZIP entries to 2,000. Large data is deliberately truncated for preview.
- SQLite is opened in memory so writes do not modify the original file.
- PDF is transferred to webview as base64 to keep workspace access restricted; consider chunked transport for larger files.
- Legacy XLS parsing is provided by `xlsx` 0.18.5. That package version has known advisories; **replace it with a maintained/audited parser before public release**. Do not open untrusted legacy `.xls` files with this prototype.
- `npm install`, `npm run check`, `npm test`, and manual F5 testing are required before distribution. No guarantee of pixel fidelity.

## Roadmap

Add true PPTX slide rendering, DOCX layout, XLS spreadsheet formatting, additional archive decoders, media previews, virtualized rows, PDF text search, a reusable worker architecture, automated fixture tests, and VS Code Web extension support.
