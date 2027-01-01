# Reader feature checklist

A check mark records a prototype result in the environments described here. It does not certify a release. Most reading and editing checks cover Windows and the web reader. Mobile, signing and installation have separate [release checks](docs/REPOSITORY.md#reader-verification).

Use [GitHub Issues](https://github.com/CLIMER-srl/pdf-dot-app/issues) to track open work and dependencies. See the [roadmap](ROADMAP.md) for milestones and the [test guide](docs/REPRODUCE.md) to reproduce results.

## Reader and navigation
- [x] [P0] Open the first page while the session is being saved.
- [x] [P0] Use multiple tabs, switch by keyboard and select a neighboring tab on close.
- [x] [P0] Restore the active draft and load other tabs on demand. A WebKit network process can occasionally hang during shutdown.
- [x] [P0] Remember page, zoom and scroll position per PDF, including after a rename.
- [x] [P0] Zoom around the pointer in single and split views.
- [x] [P0] Scroll natively and pinch to zoom around the midpoint of the gesture.
- [x] [P0] Fit a page, fit the width or use actual size, including mixed page sizes in narrow spreads.
- [x] [P0] Switch between single, continuous and two-page layouts.
- [x] [P0] Navigate thumbnails and nested outlines offline with keyboard support and independent tab positions.
- [x] [P1] Save and rename local bookmarks per PDF. Bookmarks persist across restarts.
- [x] [P0] Step backward and forward through each tab’s navigation history.
- [x] [P0] Apply dark mode to the interface and document pages.
- [x] [P0] Hide toolbars in full screen.
- [x] [P1] Crop white margins for reading. Each tab keeps its own view and the PDF stays intact.
- [x] [P1] Reflow extractable text into a single column. Remember font size and let readers return to the original lines. Touch was simulated in browser tests.
- [x] [P1] Split horizontally or vertically. Compare tabs, a second file or independent views of one document. Resize by mouse, touch or keyboard.
- [x] [P1] Move tabs between windows in the same profile with draft, page and zoom intact. Tests simulated the drop between windows.
- [ ] [P1] Reload externally modified files.

## Search and selection
- [x] [P0] Update search results as the reader types.
- [x] [P0] Count matches and show selectable previews in the active document.
- [x] [P0] Highlight all matches by default and toggle highlighting per tab.
- [x] [P1] Group matches on the scroll track and jump to a selected result.
- [ ] [P1] Search all open PDFs.
- [ ] [P1] Search a folder.
- [ ] [P1] Match whole words, case and regular expressions.
- [x] [P0] Copy text and images. Tests isolate the clipboard across five environments.
- [x] [P0] Capture a selected area as a high-resolution PNG.
- [ ] [P2] Copy tables.
- [ ] [P2] Preview internal references.

## Page organization
- [x] [P0] Remember view rotation per PDF.
- [x] [P0] Save permanent rotation for one or more pages.
- [x] [P0] Reorder by dragging or using keyboard and touch controls.
- [x] [P0] Delete and duplicate pages with independent annotations on copies.
- [x] [P0] Extract pages from thumbnail selections while preserving order and rotation.
- [x] [P0] Merge into a single PDF or split by page count into a ZIP archive.
- [ ] [P1] Insert pages or images.
- [ ] [P1] Crop and resize pages.
- [ ] [P1] Preview image quality before compression.
- [ ] [P1] Create PDFs from images.
- [ ] [P1] Edit the embedded outline.
- [ ] [P2] Edit existing text.

## Annotations
- [x] [P0] Highlight text in multiple colors.
- [x] [P0] Underline and strike through text.
- [x] [P0] Highlight a rectangular area.
- [x] [P0] Create, edit and reopen notes on text or at a page position.
- [x] [P0] Resize free-text boxes automatically.
- [x] [P0] Draw freehand and restore strokes from a draft.
- [ ] [P1] Erase individual strokes.
- [x] [P0] Draw arrows, circles, rectangles and polygons.
- [ ] [P1] Apply standard and custom stamps.
- [x] [P0] Remember styles and colors for ink, highlights and free text.
- [ ] [P1] Browse and search annotations in a panel.
- [x] [P0] Undo and redo annotations.
- [ ] [P1] Support stylus pressure and palm rejection.
- [ ] [P1] Export an annotation summary.

## Forms, signatures and OCR
- [x] [P0] Fill, save and reopen AcroForms.
- [x] [P0] Preserve checkbox, radio button and dropdown values on save.
- [x] [P0] Store personal and company profiles in a local password-protected vault.
- [x] [P0] Suggest values locally from field names, ask for confirmation and respect existing entries.
- [ ] [P1] Indicate missing required fields.
- [x] [P0] Reuse a saved graphic signature in another document.
- [x] [P0] Draw a signature by touch. Tests simulated touch on Edge and Windows x64. Physical hardware remains to be checked.
- [x] [P0] Import a signature image. Tests reopened a PDF signed with a PNG.
- [x] [P0] Flatten printable fields and annotations into a raster copy. Text in that copy cannot be selected.
- [ ] [P1] Run multilingual OCR offline.
- [ ] [P1] Produce searchable PDFs.
- [ ] [P1] Detect fields in static forms.
- [ ] [P2] Scan with a camera and correct perspective.
- [ ] [P1] Create PAdES signatures.
- [ ] [P1] Load P12 and PFX certificates.
- [ ] [P1] Verify digital signatures.
- [ ] [P2] Use smart cards and PKCS#11 tokens.
- [ ] [P2] Add trusted timestamps.
- [ ] [P2] Support XFA forms.

## Engineering and 3D PDFs
- [ ] [P1] Display PRC models in the reader.
- [ ] [P1] Display U3D models in the reader.
- [ ] [P1] Orbit, zoom and pan in 3D.
- [ ] [P1] Browse an assembly tree.
- [ ] [P1] Isolate components and adjust transparency.
- [ ] [P1] Select standard and orthographic views.
- [ ] [P2] Create section planes.
- [ ] [P2] Measure in 3D.
- [ ] [P2] Export STL, OBJ and glTF.
- [ ] [P1] Measure distances, angles and areas in 2D.
- [ ] [P1] Calibrate scale per page.
- [ ] [P2] Snap to vector geometry.
- [ ] [P1] Compare text across revisions.
- [ ] [P1] Compare revisions visually with overlays.
- [ ] [P1] Toggle optional content groups (PDF layers).

## Printing and OS integration
- [x] [P0] Preview and print. Tests used PDF output.
- [x] [P0] Print at actual size or fit to the page.
- [x] [P0] Choose whether to print annotations.
- [x] [P0] Select odd and even pages or ranges.
- [ ] [P1] Print posters and multiple pages per sheet.
- [ ] [P1] Preview PDFs in Explorer and Outlook.
- [ ] [P1] Show thumbnails in file managers.
- [x] [P0] Use Files on iOS. Simulator tests covered multiple selection, single-page export, cancellation and original-file integrity. UIKit panels received simulated selections through delegates.
- [x] [P0] Open and share files across apps offline on Android 16. Windows supports command-line opening and revealing a selected copy in Explorer. Web support depends on browser APIs.
- [ ] [P1] Customize keyboard shortcuts.
- [ ] [P1] Open a command palette.
- [x] [P0] Switch between English and Italian offline, including the image picker. The PDF.js toolbar picks up the language on the next document.
- [x] [P0] Read and select by keyboard. Linux tests checked the accessibility tree and page announcements with Orca and simulated audio output.

## Security and distribution
- [x] [P0] Read offline after initial cache setup on Windows x64 and four browsers.
- [x] [P0] Read without accounts, ads or telemetry. Tests observed no external requests during reading.
- [x] [P0] Open an AES-256 password-protected PDF and request the password again in each session.
- [x] [P0] Save a copy safely. The original survived a failed replacement on Windows and interrupted writes in Edge and Chrome. Firefox and WebKit download separate copies.
- [x] [P0] Save forms and annotations incrementally while preserving the original bytes.
- [x] [P0] Recover drafts for forms, highlights, comments, ink, text, signatures and shapes. Restore page order, rotations and selections after interruption. Merge inputs must be selected again.
- [x] [P0] Protect profiles and signatures in an encrypted local vault. Tests covered locking and wrong passwords. Applied copies and drafts remain outside the vault.
- [x] [P0] Disable PDF JavaScript by default and block automatic printing on open.
- [ ] [P1] Redact content irreversibly.
- [ ] [P1] Remove metadata.
- [x] [P0] Build Windows installers and portable ZIPs for x64, x86 and ARM64. Installer integrity was checked without installation.
- [x] [P0] Open a PDF in the portable reader on Windows x64, x86 under WOW64 and native ARM64.
- [x] [P0] Build a universal macOS DMG and open a PDF on Intel and Apple silicon.
- [x] [P0] Build AppImage, DEB and RPM packages. Open a PDF from extracted AppImages on native Ubuntu x64 and ARM64.
- [x] [P0] Open and share offline on an Android 16 emulator. Validate an unsigned AAB locally. Run ten XCTest cases on iPhone SE and iPad mini simulators.
- [x] [P0] Check manual updates locally for compatibility and SHA-256 integrity. A simulated replacement of the portable Windows build preserved the draft.
- [x] [P0] Verify 13 desktop packages and checksums in GitHub Actions. Publication is configured for version tags and was skipped in the test run.
- [ ] [P1] Provide a command-line interface.
