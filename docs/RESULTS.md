# Feasibility results

Experiments ran on 6 December 2026. The final package and independent CMS checks were completed on 7 December. All artifacts are local engineering builds. The project is ready for reader/UI selection trials. A production editor, general-purpose signature handling and full CAD support still require the release gates in the backlog.

## Environment and execution plan

Windows 10 x64 build 19045, 8 logical processors, 31.9 GiB RAM. Rust was initially absent from PATH; an isolated Rust 1.100.1 installation and workspace-local Cargo cache were used. Visual Studio 2022 Community provides x64/x86 MSVC and Windows SDK 10.0.26100.0. Ubuntu x86_64 on WSL2 supplied a Linux runtime. On Android we found SDK platform 37 and build-tools 36.0.0, installed the official NDK r28c into the lab, and used JDK 25. No Android device or AVD was listed. No Xcode, Apple SDK or Apple device was available. Git and authenticated gh were available. No GitHub writes were performed.

The execution order was inventory and original-link audit, separate native and mobile build probes, fixture/oracle tests for each spike, then packaging and architecture decisions. Earlier cost and effort estimates did not serve as implementation evidence.

## 1. CPU raster and latency

The Windows release CLI rendered page 1 of the two-page 320 × 240 pt control PDF at one pixel per point. We checked its dimensions, a red rectangle, a white background and dark text against PDFium independently. Hayro 0.9.0 rendered entirely on CPU. The optional Rust comparison used pdfium-render 0.9.7 (8179 bindings) with the no-V8 x64 community binary chromium/8193. Both this exact combination and the deliberate missing-DLL path produced the expected raster landmark. The latter selected Hayro automatically. The independent Python harness used pypdfium2 5.15.2, PDFium build 8149.

| Windows 10 x64 release CLI, 20 new processes | Median | p95 |
|---|---:|---:|
| Launch to ready marker | 13.63 ms | 22.05 ms |
| Launch to completed first CPU raster | 16.12 ms | 24.44 ms |
| Resident working set with first bitmap retained | 5.45 MiB | 5.46 MiB |

[All 20 observations and machine metadata](evidence/benchmark-windows.json). Parent timing starts before process creation. The first marker precedes opening the PDF. The second precedes PNG encoding, GPU upload and window presentation. RSS is sampled after the worker waits 150 ms for input. The system file cache was uncontrolled. The EXE was 6,721,024 bytes. These measurements do not establish cold-cache GUI startup, final idle RSS, idle CPU, scrolling frame rate or application distribution size. No forced GPU-device-loss test ran. CPU output from Windows x64, x86 under WOW64 and Linux x64 matched byte-for-byte as PNG. SHA-256 `e27904fbdd51087cd6fb7b7417cacba5a355cd500a7bca3ddd9b013f4b7f01c9`.

## 2. Editing, round-trip and signatures

The Rust lopdf writer rotated the first page by 90°, added a standard Highlight with QuadPoints and a Text annotation, filled the existing AcroForm field and replaced its normal appearance. The reopened file retained page 2, its searchable text and the outline. pypdf checked the logical field and widget; PDFium reopened and rendered the result at 240 × 320. The rotated output visibly includes the highlight, note and “After” field value. Source hash stayed unchanged. Existing destinations and every non-allowlisted PDF were refused by the full-rewrite CLI.

The separate Python signature harness created a real ephemeral certificate and four certification signatures using the PAdES subfilter on the known fixture. It validated before editing, applied the permission decision, and revalidated an incremental fill with the private test anchor and fetching disabled.

| Existing certification policy | Result on the tested fixture |
|---|---|
| P=1 | Fill, rotation and annotation refused. Tampering with covered text failed integrity. |
| P=2, unlocked Owner | Incremental field fill accepted. Original bytes remained a complete prefix. pyHanko reported valid, trusted under the test anchor, DocMDP OK and FORM_FILLING. OpenSSL independently verified the detached CMS against the ByteRange. |
| P=2, Owner locked via FieldMDP | Fill refused. |
| P=3, unlocked Owner | Incremental fill accepted and validated. Annotation creation remained disabled: the default pyHanko diff policy warns about P=3 annotation changes. |
| All four certifications | Page rotation and full rewrite refused. |

Run `python tools/verify_cms.py lab/edit/cert-2-0.filled.pdf` with OpenSSL on PATH. This independent operation checks integrity, without a public trust decision. The spike has no production-certificate issuance, live revocation, timestamps, field-tree repair, arbitrary signed-file edit entry point or B-T/LT/LTA conformance claim. Merge/split and atomic replacement of a user's original remain backlog items. Python is a test oracle for permissions; signed saving in the Rust application remains open.

## 3. PRC and U3D

lopdf follows the page annotation, resolves its /3DD stream and decodes the PDF stream filter. The harness compares extracted bytes with the original payload, validates finite coordinates and face indices, and draws the emitted local-space mesh in a standalone offline canvas. Chrome headless, with GPU disabled, exercised the keyboard orbit handler and compared pixels before rotation, after rotation and after reset. Both positive formats passed this test. Drag and wheel handlers exist; a manual touch test remains open.

| Fixture | Decoded vertices | Triangles | Observed outcome |
|---|---:|---:|---|
| Pinned external simple_cube.prc | 8 | 12 | Preview and orbit/reset passed. |
| OD30-04P850-S064459 base-mesh U3D | 4,116 | 4,658 | Preview and orbit/reset passed. |
| box.u3d with progressive CLOD | — | — | Payload extracted; explicit unsupported result, no preview generated. |

Additional PRC fixtures yielded 44 and 140 triangles in two cases. Several others produced zero supported triangles, including the school and PMI fixtures. A generated yellowtri2 PRC failed to reparse. The final positive regression uses an independent existing PDF-CAD stream pinned by SHA-256; the harness constructs the PDF container. These results establish a tessellated subset. They do not establish whole-assembly transforms, colors/materials, PMI, B-rep tessellation, calibrated units, progressive U3D, engineering accuracy, GPU performance or support for arbitrary customer PDFs. Third-party model redistribution rights remain unconfirmed; raw samples and derived models are excluded from delivery bundles.

## Platform and package evidence

| Target | Built / observed | Unverified or blocked |
|---|---|---|
| Windows 10 x64 | Release binaries for all three spikes. Real MSI with embedded cabinet and portable ZIP. Administrative extraction succeeded; extracted EXE matched portable EXE and rendered the control PDF. | Clean-machine interactive install/upgrade/uninstall, Authenticode, Windows 11 runtime, GUI and print. |
| Windows x86 | Linked x86 renderer, executed on Windows x64 under WOW64, same PNG hash. | Native 32-bit Windows 10 device and x86 installer. |
| Windows ARM64 | Core static library compiled. Final CLI link failed: installed Visual Studio lacks ARM64 linker/CRT. | ARM64 executable, installer and device. |
| Linux x86_64 | Cross-linked static musl CLI, executed in Ubuntu WSL2. AppImage, deb, rpm produced. AppImage extract-and-run and extracted deb produced the same PNG. RPM contained the matching executable by SHA-256. | FUSE mounting, native Fedora/RPM installation, desktop printing, Wayland/X11 UI and ARM64. |
| Android ARM64 | Rust cdylib linked with API-26 NDK driver. Java activity calls the native renderer. Built APK and unsigned AAB. APK v2/v3 signature verified; bundletool validated base module/dex/.so. Inspected minSdk 26, targetSdk 36, no network permission and 0x4000 alignment on every ELF LOAD segment; APK zipalign check passed. | Install/launch on Android 8 or current 16 KB device. No AVD or attached device. No Play submission. |
| iOS/iPadOS ARM64 | Renderer compiled to a static archive with 17.0 deployment target; llvm-nm confirmed exported C bridge. SwiftUI shell and XcodeGen recipe supplied. | Xcode build, simulator, device, signed archive, TestFlight and App Store review. |
| macOS Intel / Apple Silicon | Both core static archives compiled. Both final CLI link attempts reported missing xcrun/MacOSX.sdk and linker. Universal DMG recipe supplied. | Executable, DMG, notarization and Monterey/current hardware tests require a Mac. |
| Windows 7/8.1 and legacy macOS | Research assessment only. | No builds or support promise. |

The MSI and ZIP contain a release CLI and control PDF. Linux and Android packages use development-profile renderer builds, with debug symbols disabled. The Android package uses a temporary development identity. These packages exercise delivery formats; the desktop packages do not contain a complete interactive editor.

The [package manifest](evidence/packages.json) lists byte counts and SHA-256 for the seven delivered files. Each local package archive is accompanied by dependency notices. On the Windows reference host, the harness package versions are frozen in [requirements-lab-windows.txt](../tools/requirements-lab-windows.txt).

## Reproduction and provenance

Commands for the three suites and packaging tools are in the [reproduction guide](REPRODUCE.md). [Per-target build records](evidence/) record command, target and return code for the cross-build sweep. The combined Rust unit-test run passed one raster/invalid-input test; the substantive save, signature and mesh assertions run in the Python suites. GitHub Actions was prepared for manual invocation; no hosted CI run occurred.

The official Android NDK archive was checked against Google's published size and SHA-1 (`086bba43ff2f5eb0e387b15c8278bb4e0d89ba1d`). bundletool 1.18.3 jar SHA-256 `a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29`. The PDFium chromium/8193 x64 archive SHA-256 was `7af887b8d1644395b5b2f536c67e58c8901e6cd5d3ae78b6d1aa94e6cb92017f`. Windows packaging used WiX 3.14.1; Linux used nfpm 2.49.0 and appimagetool build 370. The [locked license inventory](evidence/locked-licenses.json) includes optional, transitive and platform-specific dependencies. The release gate includes auditing embedded fonts, CMaps, models, the toolchain runtime and the final binary notices.

Immediate engineering decision: retain both 2D adapters through a representative corpus trial, keep signed edits permission-gated, and expose 3D only for verified mesh encodings. Prioritize a device-tested reading shell, a real GUI benchmark and the signed-save corpus before promising OS coverage or selecting a final toolkit.
