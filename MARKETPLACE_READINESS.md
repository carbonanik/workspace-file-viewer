# Marketplace readiness review

**My verdict — 7/10. Feature-rich enough to publish, but I would fix several issues before making it publicly available.**

Workspace File Viewer has a strong selling point. Developers can preview 21 different file extensions inside VS Code using a single extension, with local processing and no telemetry.

I recommend releasing it as a **public pre-release version 0.3.0** after addressing the following issues.

## 1. Current maturity

| Area | Rating | Assessment |
|---|---:|---|
| Features | 9/10 | Excellent format coverage |
| Architecture | 8/10 | Modular adapters, lazy loading, worker support |
| UI and UX | 8/10 | Feature-rich viewers with theme support |
| Security | 5/10 | Dependencies need attention |
| Performance | 7/10 | Large document handling needs improvement |
| Testing | 7/10 | Good automated coverage |
| Documentation | 5/10 | Currently developer-oriented |
| Marketplace readiness | 4/10 | Publishing configuration incomplete |

### What I verified

- ✅ TypeScript compilation passed.
- ✅ All 52 automated tests passed.
- ✅ VSIX packaging succeeded.
- ✅ Pre-release packaging succeeded.
- ✅ DOCX browser regression tests passed.
- ⚠️ SQLite browser test failed because of an ambiguous test selector. It passed after correcting the selector in a temporary copy.
- ❌ Production dependency audit reported **4 high and 6 moderate vulnerabilities**.

I haven't verified the installed extension across Windows, macOS and Linux in actual VS Code sessions.

## 2. What you should fix before publishing

### 🔴 Priority 1 — Security

| Dependency | Problem | Recommendation |
|---|---|---|
| `xlsx` 0.18.5 | Prototype pollution and denial-of-service advisories | Replace with a maintained version or temporarily remove legacy XLS support |
| `pdfjs-dist` 5.7.284 | High-severity JavaScript execution advisory | Upgrade the matching viewer and library to a patched version |
| `exceljs` dependencies | Vulnerabilities in transitive dependencies | Review affected functionality and update safely |

Your PDF viewer already disables scripting and implements a Content Security Policy, which are documented mitigations. The audit findings don't establish that every vulnerability is exploitable in this extension.

References include the [PDF.js advisory](https://github.com/advisories/GHSA-hq66-cqwq-w95j), [SheetJS prototype pollution advisory](https://github.com/advisories/GHSA-4r6h-8v6p-xvw6) and [SheetJS denial-of-service advisory](https://github.com/advisories/GHSA-5pgg-2g8v-p4x9).

### 🔴 Priority 2 — Marketplace configuration

Your `package.json` still contains `"publisher": "local-dev"`.

Register a Marketplace publisher and configure your actual publisher ID. I also recommend adding:

- Repository URL
- Homepage
- Bug reporting URL
- Search keywords
- `CHANGELOG.md`
- Marketplace banner
- Support information

Your existing MIT license and 256 × 256 PNG icon are good foundations.

### 🔴 Priority 3 — Performance and reliability

Your SQLite viewer already uses an isolated worker, which is a good architectural decision. Extend that approach to expensive document parsers.

- Move spreadsheet and presentation parsing into cancellable workers.
- Add loading progress and cancellation.
- Enforce decompressed document size limits consistently.
- Add a configurable SQLite snapshot size limit. SQLite currently bypasses the general 25 MB preview limit.
- Test large and malformed files.

### 🟠 Priority 4 — Package optimization

Your freshly generated VSIX is **8.63 MB**.

I found approximately 3.5 MB of compressed source maps and an unused packaged logo. Excluding these could reduce the package to approximately **5.1 MB**.

Also review third-party license notices before distribution.

## 3. What features should you add?

You already have enough file formats for a first release. I would prioritize usability.

| Feature | Priority |
|---|---|
| Open as Text button across viewers | High |
| Loading progress and cancellation | High |
| User-controlled default file associations | High |
| Hide preview command for unsupported files | High |
| Clear file size and truncation warnings | High |
| Keyboard shortcuts and accessibility | Medium |
| ODT, ODS and ODP support | Medium |
| RAR and 7Z archive previews | Medium |
| Additional font formats | Low |
| Media previews | Low |

One particularly important UX issue is that your custom editor uses `"priority": "default"` for every supported format. Developers who frequently edit CSV and TSV files may find automatic read-only previews disruptive. Make those formats opt-in or provide an easy switching mechanism.

## 4. Improve the Marketplace listing

Your current README describes the project as an MVP and starts with development installation instructions. Rewrite it specifically for end users.

### Suggested title

**Workspace File Viewer — PDF, Excel, Word, PowerPoint & SQLite**

### Suggested description

> Preview PDFs, spreadsheets, Word documents, PowerPoint presentations, SQLite databases, archives, fonts and more directly inside VS Code. Local processing, no uploads, no telemetry.

Include screenshots or short GIFs demonstrating:

- PDF navigation and search
- Excel spreadsheet viewing
- Word document rendering
- PowerPoint presentation mode
- SQLite browsing and filtering
- ZIP archive exploration

Also correct the SQLite documentation. It currently describes in-memory processing, while the implementation uses temporary disk snapshots.

**Before making your repository public**, review the 22 tracked files under `test-file/`. They include a personal résumé, documents and archives. They are excluded from the VSIX, but would be visible in a public repository.

## 5. Recommended publishing strategy

| Version | Goal |
|---|---|
| `0.3.0` | Public pre-release after security and packaging fixes |
| `0.3.x` | Address user feedback and compatibility issues |
| `0.4.0` | First stable Marketplace release |
| `1.0.0` | Mature, well-tested release |

Once the fixes are complete:

1. [Create a Marketplace publisher](https://marketplace.visualstudio.com/manage).
2. Update the publisher ID and version.
3. Run the release checks.

```bash
npm ci
npm run check
npm test
npm audit --omit=dev
npm run package:vsix -- --pre-release
```

4. Install and test the resulting VSIX in a clean VS Code profile.
5. Upload the tested VSIX through the Marketplace publisher dashboard.

Your existing packaging script already supports the pre-release flag. I verified it successfully. Microsoft's [official publishing guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension) covers the full process.

## Final recommendation

**Stop expanding format support for now and focus on release quality.**

The strongest differentiator is having multiple capable document viewers in one privacy-friendly extension. That is already a compelling product.

I would address security, reliability, documentation and Marketplace presentation, then publish the pre-release and gather feedback.

I completed this assessment without modifying your project files or publishing anything.
