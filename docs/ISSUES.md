# Initial GitHub issue backlog

Use [GitHub Issues](https://github.com/CLIMER-srl/pdf-dot-app/issues) for current priorities, status and follow-up release checks. This file preserves the original issue definitions for the importer. The PDF identifiers are stable local keys. M0–M3 refer to the [roadmap](../ROADMAP.md).

## PDF-01 · Prepare repository and confirm release identity

**P0 · M0**  |  Depends on no earlier issue.

**Acceptance**  Record PDF. as the working display name, approve the GitHub slug and owner, and select an OSI-approved project license after reviewing linked code and assets. Record store name and trademark clearance as release work.

**Test**  Record the GitHub slug check, verify the approved license and third-party notices in the initial tree, and preview the issue import. Track store and mark decisions with dates, territories and query evidence.

## PDF-02 · Define offline security and decoder limits

**P0 · M0**  |  Depends on no earlier issue.

**Acceptance**  Disable document actions, external references and network access. Bound file, expanded stream, image, model, time and nesting budgets.

**Test**  Test over-budget files, cancellation and repeated opening under process limits. Observe sockets and filesystem writes.

## PDF-03 · Compare 2D engines against a real corpus

**P0 · M0**  |  Depends on PDF-02.

**Acceptance**  Compare pinned no-V8 PDFium and Hayro on vector drawings, scans, CJK, transparency, encryption and rotated crop boxes.

**Test**  Track pixel diffs, missing fonts, text extraction and supported failures for each fixture in two independent readers.

## PDF-04 · Choose accessible UI and CPU presentation

**P0 · M0**  |  Depends on PDF-03.

**Acceptance**  Compare Slint, Iced or egui and native mobile shells on IME, touch, stylus, accessibility and GPU fallback. Present a local PDF through the Rust renderer in a trial window with zoom and capture startup, idle memory and first-presented-page timings.

**Test**  Disable GPU initialization and induce device loss. Exercise keyboard-only input, NVDA, VoiceOver and TalkBack.

## PDF-05 · Implement tabs and lazy session restore

**P0 · M1**  |  Depends on PDF-04.

**Acceptance**  Restore page, zoom and scroll metadata. Open only the selected document. Handle expired file grants and missing files.

**Test**  Restore 50 tabs after forced close. Check document handles and raster allocations before selecting a second tab.

## PDF-06 · Implement navigation, search and view rotation

**P0 · M1**  |  Depends on PDF-03, PDF-05.

**Acceptance**  Provide fit modes, anchored zoom, outline, thumbnails, reversible view rotation, numbered search hits, excerpts and cancellation.

**Test**  Exercise a 1500-page manual with Unicode and rotated pages. Check result ordering, responsive input and unchanged original hash.

## PDF-07 · Save atomically according to document permissions

**P0 · M1**  |  Depends on PDF-02.

**Acceptance**  Evaluate encryption, all signature revisions, DocMDP and FieldMDP. Write to a sibling temporary file and verify before replacement.

**Test**  Test P1/P2/P3, locks, multiple signatures, modified bytes, disk full, existing target, interruption and concurrent file changes.

## PDF-08 · Persist rotation, reorder, merge and split

**P0 · M1**  |  Depends on PDF-07.

**Acceptance**  Resolve inherited page rotations. Maintain page trees, outlines, destinations, boxes and form references across edits.

**Test**  Open outputs in two readers and compare page order, text and widgets. Check source preservation and signed-document refusals.

## PDF-09 · Create standard annotations, graphic signatures and undo

**P0 · M1**  |  Depends on PDF-07.

**Acceptance**  Support highlights including free areas, notes, auto-sized free text, ink, shapes and signature images. Maintain reusable styles and reversible commands.

**Test**  Test visual appearance and logical annotation types after save/reopen, opacity, undo/redo and pen placement on rotated pages.

## PDF-10 · Fill AcroForm with consistent values and appearances

**P0 · M1**  |  Depends on PDF-07.

**Acceptance**  Support field inheritance, repeated widgets, text, radios, checkboxes and dropdowns. Surface required fields and unsupported XFA.

**Test**  Inspect field and widget states and rendered appearance independently. Test RTL, missing fonts, field locks and explicit flatten on a copy.

## PDF-11 · Support native print and preview

**P0 · M1**  |  Depends on PDF-03, PDF-09, PDF-10.

**Acceptance**  Choose paper, range, orientation, actual size/fit, odd/even pages and annotation inclusion with platform dialogs.

**Test**  Print mixed-orientation pages to file and a physical printer. Check margins, scale, filled fields, annotations and cancellation.

## PDF-12 · Measure user-facing startup, idle and motion

**P0 · M1**  |  Depends on PDF-04, PDF-05, PDF-06.

**Acceptance**  Define reference devices and corpus. Target cold ready under 300 ms, idle RAM under 50 MB, first presented page under 500 ms, base under 50 MB, 60 fps and near-zero idle CPU.

**Test**  Publish p50/p95 cold and warm runs, idle CPU over 60 s, frame times and per-ABI package sizes. Retain correctness and accessibility gates.

## PDF-13 · Qualify Windows installer and portable

**P0 · M1**  |  Depends on PDF-01, PDF-02, PDF-04.

**Acceptance**  Produce signed per-user installer with upgrade/removal and a self-contained portable mode. Qualify Windows 10/11 and each supported CPU.

**Test**  Test clean VMs, WOW64 and native ARM64, removable paths, DLL provenance, no system settings left by portable mode and upgrade recovery.

## PDF-14 · Build and qualify macOS universal DMG

**P0 · M1**  |  Depends on PDF-01, PDF-04.

**Acceptance**  Link both slices with Monterey floor. Sign, notarize and staple the DMG for direct installation.

**Test**  Run Gatekeeper offline, open/edit/print on Intel and Silicon at the minimum and current OS. Inspect deployment targets for native libraries.

## PDF-15 · Qualify AppImage, deb and rpm

**P0 · M1**  |  Depends on PDF-01, PDF-04.

**Acceptance**  Document ABI floor and package desktop integration and notices for Linux x64 and qualified ARM64 systems.

**Test**  Launch on baseline Debian/Ubuntu and Fedora, test FUSE/deb/rpm installation, native printing, Wayland/X11 and CPU presentation.

## PDF-16 · Qualify Android 8+ and Google Play delivery

**P0 · M1**  |  Depends on PDF-01, PDF-03, PDF-04.

**Acceptance**  Use minSdk 26, current target API, SAF, signed release APK/AAB, no INTERNET permission and bundled native code. Confirm the Play listing title before distribution.

**Test**  Install on API 26 and a current 16 KB ARM64 device. Inspect ELF/ZIP alignment and permissions, survive lifecycle events and run pre-launch checks.

## PDF-17 · Qualify iPhone and iPad from version 17

**P0 · M1**  |  Depends on PDF-01, PDF-03, PDF-04.

**Acceptance**  Build a signed archive with the submission SDK, 17.0 floor and Files integration. With active membership, validate the listing name in App Store Connect before preparing store metadata.

**Test**  Run on minimum and current devices, test grants, VoiceOver, memory warnings, offline open and TestFlight distribution.

## PDF-18 · Protect local profiles and smart fill

**P0 · M2**  |  Depends on PDF-10.

**Acceptance**  Map fields with offline rules and user aliases. Preview suggestions. Encrypt profiles using OS-protected keys and support lock/erase.

**Test**  Test ambiguous fields, locked keyring, cancellation and shared devices. Check logs, temp files and backups for plaintext.

## PDF-19 · Load OCR on demand

**P1 · M2**  |  Depends on PDF-03, PDF-07.

**Acceptance**  Support licensed language packs and aligned selectable text while preserving source images.

**Test**  Measure word error and coordinates on rotated bilingual scans, cancel mid-page, and confirm no OCR initialization on ordinary launch.

## PDF-20 · Create and validate PAdES signatures

**P1 · M2**  |  Depends on PDF-07, PDF-10.

**Acceptance**  Separate graphic signing from certificate signing and trust. Implement B-B first. Handle P12/PFX safely and label absent timestamp/revocation evidence.

**Test**  Use two validators, untrusted/expired certificates and offline evidence. Gate B-T/LT/LTA and token support on separate fixtures.

## PDF-21 · Expose lazy, bounded 3D preview

**P1 · M2**  |  Depends on PDF-02, PDF-03.

**Acceptance**  Activate PRC/U3D only on request. Expose exact supported encodings, reference resolution and poster fallback. Keep extraction and decoding isolated.

**Test**  Verify mesh counts, face bounds and orbit/pan/zoom on real samples. Reject unsupported progressive/compressed cases and preserve the original.

## PDF-22 · Add split view, revision comparison and broader search

**P1 · M2**  |  Depends on PDF-06.

**Acceptance**  Independent pane positions and optional sync, text/overlay differences and cancellable multi-tab/folder search.

**Test**  Compare inserted and shifted pages, RTL and scans. Confirm alignment, repeatable navigation and unchanged input hashes.

## PDF-23 · Calibrate 2D and engineering measurements

**P1 · M3**  |  Depends on PDF-21, PDF-22.

**Acceptance**  Respect UserUnit, per-page scale, units, rotation and model transforms. Label tessellation precision and reject unknown scales.

**Test**  Compare distances, areas and angles to dimensioned references at a stated tolerance in both orientations.

## PDF-24 · Decide legacy Windows and macOS support

**P2 · M3**  |  Depends on PDF-03, PDF-04, PDF-12.

**Acceptance**  Assess Windows 7/8.1 and pre-Monterey against maintained OS security, toolchain, codecs and driver availability.

**Test**  Record VM results, servicing evidence and go/no-go per target. Reject options that require freezing an insecure engine.

## PDF-25 · Audit release provenance, licensing and privacy

**P0 · M1**  |  Depends on PDF-01, PDF-02, PDF-13, PDF-14, PDF-15, PDF-16, PDF-17.

**Acceptance**  Record exact inputs, builds, fonts, model licenses and notices per distributed binary. Document optional updates and truthful store metadata.

**Test**  Use offline fresh installs, network monitoring and checksum verification. Check source archives for credentials and CI release permissions.

## PDF-26 · Expand CAD assembly interaction and exports

**P2 · M3**  |  Depends on PDF-21, PDF-23.

**Acceptance**  Prototype transforms, hierarchy, isolation, transparency, sectioning, orthographic views and user-requested STL/OBJ/glTF export.

**Test**  Check instancing, missing geometry, units, normals and bounds in an independent CAD viewer. Reject incomplete geometry for precision work.
