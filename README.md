<p align="center">
  <img src="resources/logo.png" alt="Workspace File Viewer logo" width="420">
</p>

# Workspace File Viewer — PDF, Excel, Word, PowerPoint & SQLite

Preview PDFs, spreadsheets, Word documents, PowerPoint presentations, SQLite databases, archives, fonts and more directly inside VS Code. **Local processing, no uploads, no telemetry.**

## Highlights

- **21 file extensions in one extension** — switch effortlessly between documents, spreadsheets, slides, databases, archives, emails, calendars, and fonts without leaving VS Code.
- **Privacy-first & offline** — files are read locally through VS Code's filesystem API. No remote servers, no CDN dependencies, and no telemetry.
- **Read-only by design** — source files are never modified; PDF/DOCX copies, slide PNGs, and table exports always write through a native save dialog.
- **Easy text fallback** — every viewer includes an **Open as Text** button, and `.csv`/`.tsv` files stay editable by default with opt-in table previews.

## Supported Formats

| File types | Preview capabilities | Notes & limitations |
|---|---|---|
| `.pdf` | Full PDF.js viewer: text selection, search, thumbnails, outline, attachments, layers, forms, zoom, page navigation, and Save Copy | Source stays unchanged; PDF scripting and remote model downloads are disabled |
| `.xlsx`, `.xls`, `.xlsm` | Multi-sheet viewer: styles, merged cells, formulas, frozen panes, notes, hyperlinks, search, range stats, and CSV/JSON export | Read-only cached formula values; charts/drawings omitted; VBA macros never execute |
| `.csv`, `.tsv` *(opt-in)* | Header-aware table with datatype color coding and truncation indicators | Opens as text by default; right-click → **Workspace Viewer: Open Preview** or **Reopen Editor With…** |
| `.docx` | Sandboxed paginated renderer: styling, images, tables, headers/footers, footnotes, outline, comments, search, tracked-change toggle, Save Copy | Uses explicit/saved document page breaks (not automatic Word reflow) |
| `.pptx`, `.ppsx`, `.pptm`, `.ppsm`, `.potx`, `.potm` | Visual SVG slides, thumbnail sidebar, fullscreen **Present** mode, zoom/pan, search, speaker notes, extracted text, and PNG export | Best-effort OOXML rendering; SmartArt/SVG/EMF/WMF/animations are approximated or flagged |
| `.sqlite`, `.sqlite3`, `.db`, `.db3` | Paginated table browser in an isolated worker: table search, full-table search/filtering, sorting, cell inspector, CSV/JSON export, live change detection | Reads from a private read-only temporary disk snapshot (with WAL replay); source files are never altered |
| `.zip` | Collapsible directory tree with entry counts and human-readable file sizes | Listing only; archive contents are never extracted or executed |
| `.ttf` | Interactive specimen preview (12–72 px), editable sample text, and size slider (12–120 px) | Browser-supported TrueType fonts only |
| `.eml` | Headers (`From`, `To`, `Subject`, `Date`, attachments count) and plain-text body | Embedded HTML, remote images, and attachments are disabled for privacy |
| `.ics` | Parsed calendar event summary, start/end timestamps, and location | Shows raw iCalendar timestamps without recurrence expansion or timezone conversion |

> **Not supported:** Legacy binary `.doc` / `.ppt`, `.xlsb`, `.rar`, `.7z`, `.msg`, and password-protected Office files.

## Usage

1. Click any supported binary/document file in the Explorer (`.pdf`, `.xlsx`, `.docx`, `.pptx`, `.sqlite`, `.zip`, `.ttf`, etc.) to open its preview directly.
2. For `.csv` or `.tsv` files (which open in VS Code's text editor by default), right-click the file and select **Workspace Viewer: Open Preview**, or use **Reopen Editor With… → Workspace File Viewer (Table Preview)**.
3. Use **Open as Text** inside any viewer toolbar to switch back to VS Code's default editor at any time.

To make table preview the default for CSV/TSV in your settings:

```json
"workbench.editorAssociations": {
  "*.csv": "workspaceViewer.delimitedPreview",
  "*.tsv": "workspaceViewer.delimitedPreview"
}
```

## Extension Settings

| Setting | Default | Description |
|---|---|---|
| `workspaceViewer.maxFileMB` | `25` | Maximum file size (MB) to load for non-SQLite previews (`1`–`200`). |
| `workspaceViewer.sqlite.maxFileMB` | `100` | Maximum SQLite database + WAL size (MB) to copy into a read-only snapshot (`1`–`1024`). |
| `workspaceViewer.maxRows` | `1500` | Maximum spreadsheet/CSV rows to preview per table (`100`–`10000`). SQLite uses database-level pagination. |
| `workspaceViewer.maxArchiveEntries` | `2000` | Maximum ZIP entries to list (`50`–`10000`). |
| `workspaceViewer.pdf.default.scale` | `"auto"` | Default PDF zoom (`auto`, `page-actual`, `page-fit`, `page-width`, or numeric scale like `1.25`). |
| `workspaceViewer.pdf.default.sidebar` | `false` | Show the PDF thumbnails sidebar when opening a PDF. |
| `workspaceViewer.pptx.autoReload` | `true` | Automatically reload PowerPoint previews when the source file changes on disk. |

## Security & Privacy Notes

- **Local execution**: All parsing and rendering happen inside VS Code with restrictive Content Security Policies (nonce-protected scripts, disabled PDF scripting, sandboxed DOCX iframe, and no external network requests).
- **Isolated workers**: SQLite queries, spreadsheets, and PowerPoint parsing run in isolated worker threads with cancellable loading states and decompressed size limits.
- **SQLite snapshots**: Opening a `.sqlite` / `.db` file copies the database and replays committed `-wal` frames into a private temporary snapshot directory (`os.tmpdir()`), leaving the original database and sidecars untouched.

## Documentation, Support & Contributing

- Project homepage: [Workspace File Viewer](https://carbonanik.github.io/workspace-file-viewer/)
- Bug reports & feature requests: [GitHub Issues](https://github.com/carbonanik/workspace-file-viewer/issues)
- Questions & Q&A: [GitHub Discussions](https://github.com/carbonanik/workspace-file-viewer/discussions)
- Building from source, tests, and contributor guide: [CONTRIBUTING.md](CONTRIBUTING.md)
- Release history: [CHANGELOG.md](CHANGELOG.md)
- License: [MIT](LICENSE)
