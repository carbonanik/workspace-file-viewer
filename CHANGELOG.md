# Changelog

All notable changes to **Workspace File Viewer** are documented in this file.

## [0.3.0] — 2026-12-19

### Added
- **Project homepage & GitHub community setup**: added static GitHub Pages site (`docs/`), structured Bug Report and Feature Request issue forms, GitHub Discussions Q&A routing, and `carbonanik` Marketplace publisher metadata (`repository`, `homepage`, `bugs`, `qna`).
- **Open as Text** action across all viewers (spreadsheets, Word, PowerPoint, SQLite, archives, email, calendar, TrueType fonts, delimited tables, and PDF).
- **Cancellable worker parsing & loading status** for spreadsheets (`.xlsx`, `.xls`, `.xlsm`, `.csv`, `.tsv`) and presentations (`.pptx`, `.ppsx`, `.pptm`, `.ppsm`, `.potx`, `.potm`) with a **Cancel** button and VS Code status progress indicator.
- **Configurable SQLite snapshot size guard** (`workspaceViewer.sqlite.maxFileMB`, default `100` MB) checking database + WAL sizes before snapshotting.
- **Consistent ZIP / OOXML decompressed budgets** (32 MB per part, 128 MB expanded, 10,000 entries) shared across presentations, workbooks, and Word documents.
- **Truncation notices** surfaced consistently for CSV/TSV delimited tables, long email bodies, and large `.ics` calendars.
- Marketplace metadata (`keywords`, `galleryBanner`), `CHANGELOG.md`, and `CONTRIBUTING.md`.

### Changed
- **Replaced `exceljs` with a custom bounded OOXML workbook parser** (`src/adapters/ooxmlWorkbook.ts` using `jszip` + `fast-xml-parser`) for `.xlsx`/`.xlsm`, shrinking `dist/spreadsheets.js` from 4.5 MB to 1.5 MB and eliminating all transitive audit advisories (`unzipper`, `glob`, `uuid`).
- **Upgraded `pdfjs-dist` and vendored viewer assets to `6.5.438`** (resolving `GHSA-hq66-cqwq-w95j`), preserving all non-editing reader UI trims.
- **Upgraded SheetJS (`xlsx`) to `0.20.3`** (via official `cdn.sheetjs.com` tarball) to resolve the `0.18.5` prototype pollution (`GHSA-4r6h-8v6p-xvw6`) and ReDoS (`GHSA-5pgg-2g8v-p4x9`) advisories while retaining `.xls` preview support.
- **Opt-in CSV/TSV table previews**: moved `*.csv` and `*.tsv` to `"priority": "option"` (`workspaceViewer.delimitedPreview`) so plain-text CSV/TSV editing remains the default while table preview stays one click away via **Workspace Viewer: Open Preview** or **Reopen Editor With…**.
- **Scoped Explorer context menu**: `Workspace Viewer: Open Preview` now appears only for supported file extensions.
- **Leaner VSIX packaging**: excluded `dist/*.map` source maps and unused `resources/logo.png` from packaged `.vsix` archives.
- **End-user documentation**: rewrote `README.md` for extension users and updated SQLite docs to accurately describe read-only temporary disk snapshots with WAL replay.

### Fixed
- Fixed strict Playwright selector ambiguity in `test/sqlite-browser.cjs` (`Database tables` listbox scoping).

---

## [0.2.0]

- Added interactive spreadsheet viewer for `.xlsx`, `.xls`, and `.xlsm` (styles, merges, formulas, frozen panes, notes, links, search, range selection, and CSV/JSON export).
- Enhanced SQLite browser layout, responsiveness, filtering, sorting, and WAL snapshot handling.
- Refined DOCX viewer isolation, outline, comments, tracked-change toggle, and browser regression suite.
- Improved ZIP archive directory tree viewer and accessibility.

## [0.1.9]

- Added visual PowerPoint viewer (`.pptx`, `.ppsx`, `.pptm`, `.ppsm`, `.potx`, `.potm`) with fullscreen presentation mode, speaker notes, slide search, and PNG export.
- Integrated locally trimmed PDF.js `5.7.284` viewer with nonced CSP and blob worker startup.
- Added TrueType font (`.ttf`) specimen viewer and local build/install scripts.
