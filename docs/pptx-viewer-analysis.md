# PowerPoint viewer inspection and implementation

Inspected on 2026-11-17. Reference: astx-jp/vscode-pptx-viewer, publicly advertised version 0.2.0. This report distinguishes published capabilities from independently implemented behavior. It does not claim pixel equivalence with PowerPoint or feature parity with the reference.

## Reference feature inventory

The following is the complete inventory of user-facing capabilities found in the reference's public README, changelog, and extension manifest. Release notes describe intended support, not a guarantee for every presentation.

| Area | Published capabilities |
| --- | --- |
| Integration | Default VS Code custom editor; works in compatible editors such as Cursor and Windsurf; no installed PowerPoint, LibreOffice, or conversion service required |
| Formats | PPTX presentations, PPSX shows, PPTM/PPSM macro-enabled files, POTX/POTM templates; macros ignored |
| Privacy | Local processing; no file uploads or required network requests |
| Navigation | Previous/next slide, direct slide entry, thumbnail sidebar, keyboard navigation |
| View | Zoom and pan; Ctrl+wheel, Ctrl+plus/minus, drag to pan; restoration after switching tabs |
| Reload | Automatic refresh on disk changes; configurable `pptxViewer.autoReload` |
| Export | Copy the current slide as PNG; save PNG with Shift+click on the export control |
| Text | Mixed runs, typefaces, embedded fonts, font inheritance, bold, kerning, wrapping, alignment, paragraph/line spacing, vertical positioning, bullets and bullet colors, inline fields, generated dates |
| Shapes | OOXML preset geometry including stars, arrows, ribbons, callouts and flowchart shapes; rotation, flips, transformed groups |
| Fills and effects | Theme colors, gradients, patterns, tiled theme backgrounds, theme shadows, glow, blur, dashed/double outlines, arrowheads |
| Images | Embedded pictures, scaling, cropping, opacity, rotated/flipped groups |
| Tables | Text alignment, vertical alignment, spacing, borders, merged cells, numeric formatting details |
| Charts | Bars and perspective 3D bars; line, scatter, bubble, pie/doughnut and 3D surface charts; chart colors, legends, data labels and axis titles |
| SmartArt | Several layouts including organization charts and pyramids; text fitting, gradients and colors; unsupported diagrams become placeholders |
| Hyperlinks | Shapes, pictures and text open supported hyperlinks through VS Code |
| Diagnostics | Unsupported-element detection/overlays; warnings for fonts, macros, structural issues and AI-generated metadata; issue-report shortcut |
| Local diagnostics | Local usage counts included only when preparing issue reports, with no automatic transmission |
| Robustness | Handling for closed tabs during parsing, large files, concurrent rendering and tab redraw |
| Developer hooks | Stable `__parsePptx` and `__loadSlide` exports advertised for external headless wrappers; public manifest lists integrity, regression, screenshot and release checks |

Sources: [README](https://github.com/astx-jp/vscode-pptx-viewer/blob/main/README.md), [changelog](https://github.com/astx-jp/vscode-pptx-viewer/blob/main/CHANGELOG.md), [manifest](https://github.com/astx-jp/vscode-pptx-viewer/blob/main/package.json).

Limitations explicitly published by the reference: best-effort fidelity, no encrypted/password-protected decks, ignored macros. Its [license](https://github.com/astx-jp/vscode-pptx-viewer/blob/main/LICENSE) allows unmodified use and prohibits copying, modification and derivative works without permission. No reference implementation code or assets were incorporated into this project.

## How the reference achieves slide rendering

Verified from its public documentation: it interprets OOXML directly instead of converting slides to PDF or flattened pictures. The manifest declares JSZip and fast-xml-parser, image/font-related dependencies, and a separate webview bundle. The README identifies ECMA-376 preset geometry data; the changelog describes embedded fonts transferred as binary data and hyperlinks routed through VS Code.

The following explains the underlying OOXML mechanism, rather than claiming to reconstruct unpublished implementation details:

1. A presentation is a ZIP package containing slide XML, relationships, layouts, masters, themes and media.
2. The presentation's slide-ID list and relationships determine order. Sorting `slide1.xml`, `slide2.xml`, etc. produces incorrect ordering for rearranged decks.
3. Each slide can inherit a layout, which inherits a master. Theme colors, fonts, paragraph defaults, backgrounds and placeholder bounds must be resolved through that hierarchy.
4. Shapes use DrawingML positions and sizes in English Metric Units (914,400 per inch), rotations in 1/60,000 degree, group child coordinate systems, and XML object order for stacking.
5. Formatted text comprises paragraphs and individual runs, with fonts, colors, size, spacing, bullets and inline breaks. Copying all `<a:t>` nodes into one text block discards layout.
6. Image and chart relationships refer to other ZIP parts. Pictures need crops, opacity and transforms. Tables need grid dimensions and spans. Charts contain cached series values that can be drawn without opening their embedded workbook.
7. A webview can draw those interpreted objects and apply view zoom independently of their original slide coordinates. PNG export rasterizes the current static rendering.

Microsoft documents the package relationships and inheritance in [Structure of a PresentationML document](https://learn.microsoft.com/en-us/office/open-xml/presentation/structure-of-a-presentationml-document). Advanced typography, arbitrary shape geometry, SmartArt and 3D charts require substantial additional rendering logic; XML parsing alone cannot provide PowerPoint fidelity.

## Changes in this project

Previously the PPTX adapter scanned slide filenames and extracted text using regular expressions. It rendered a theme-colored text card; positions, backgrounds, shapes, images and charts were lost.

The replacement is an independent, typed scene renderer:

- `src/adapters/presentations.ts`: ZIP/ordered XML parsing; actual slide order; layout/master relationships; placeholder bounds and style inheritance; theme colors and fonts; EMU conversion; object order; groups and transforms; text runs, bullets, alignment and spacing; raster image embedding/deduplication/cropping/opacity; tables with spans; cached bar/line/pie/doughnut chart approximations; notes; hidden-slide metadata; diagnostics.
- `src/core/presentation.ts`: data-only presentation model shared between host and webview.
- `src/webview/slides.ts`: SVG geometry and selectable text, measured wrapping, thumbnails loaded when visible, previous/next/jump and keyboard navigation, fit/custom zoom, Ctrl+wheel, Shift+drag or middle-button pan, slide/notes search, notes/text panels, safe HTTP(S) links, PNG copy/save, saved slide/view state.
- Extension integration: all six OOXML formats, native PNG save dialog, source overwrite protection, optional debounced file watching, stale parse result suppression, observer/listener cleanup.

The improvement is relative to this project's original text-only preview. The reference advertises a broader advanced rendering feature set.

## Fidelity boundaries

- Installed system fonts or their substitutes are used. Embedded/obfuscated fonts are not decoded. Font metrics can differ between platforms.
- Common preset shapes are approximations. Arbitrary custom geometry, exact adjustment guides, advanced effects and 3D are not implemented.
- Linear gradient fills and direct outer shadows work; pattern/picture fills and full theme effects do not.
- Raster pictures (PNG/JPEG/GIF/WebP/BMP) are embedded locally. SVG/EMF/WMF pictures and external pictures are represented by placeholders.
- Table spans, dimensions, text and direct fills work. Built-in table styles and exact individual edge borders are approximated.
- Simple clustered bar, line, pie and doughnut charts use cached values with simplified styling. Other/combination/stacked charts are placeholders. No workbook recalculation, 3D, exact legends/axis formatting or data labels.
- Vertical text is approximate; animations and transitions remain static. SmartArt, multimedia and embedded objects are placeholders. Date/slide fields use stored text rather than recalculating field values.
- Search filters slide thumbnails using extracted slide/notes text; it does not highlight words within the rendered canvas.
- PNG export captures this renderer's interpretation. Copy depends on webview clipboard permissions; Save PNG uses VS Code's save dialog.

## Resource and content handling

The existing input size setting remains in force. Presentation-specific limits are 300 slides, 10,000 ZIP entries, 30,000 scene objects, 32 MB per decompressed part, 128 MB cumulative decompressed parts, 100 XML nesting levels and 30 nested groups. PNG output is capped at 4096 pixels per side. Parsers are initialized only when needed.

Document-supplied XML never becomes executable HTML/SVG: the host produces typed data, and the browser creates a fixed set of SVG elements with DOM APIs and `textContent`. External media is never fetched. Only explicit HTTP(S) hyperlink clicks can open URLs through VS Code. DOCTYPE/entity declarations are rejected. Macros are never executed. Dynamic dimensions require inline style attributes, so the shared shell permits style attributes while retaining restricted stylesheet and script sources. Parsing still occurs in the extension host; it is not cancellable worker isolation.

## Verification

- TypeScript checks, extension/webview build and all 34 automated tests pass.
- Generated ZIP fixtures cover non-filename slide ordering, EMU conversion, mixed text runs and breaks, theme/master/layout inheritance, notes filtering, raster image deduplication/crops, external image rejection, groups/stacking, table spans, cached charts and chart fallbacks, all format routes, malformed XML, missing parts, path traversal and entity declarations. Provider tests cover automatic reload/configuration, PNG validation/cancellation/source protection and HTTP(S) link routing.
- Browser checks use the supplied 19-slide architecture deck to exercise actual SVG rendering and PNG rasterization. These validate the renderer in Chromium; a full interactive VS Code Extension Development Host check is still useful for clipboard permissions and native save dialogs.

Manual checks: open the supplied deck, navigate to slides 17/18, inspect connectors and labels, search for a phrase, open Notes/Text, zoom and pan, save PNG, regenerate the source file and confirm slide/zoom preservation. Set `workspaceViewer.pptx.autoReload` to `false` to disable automatic refresh.
