# Architecture and decisions

The Cargo workspace currently has three independently invocable packages. `render-probe` owns the CPU raster and Android bridge, `edit-probe` the allowlisted full rewrite, and `model-probe` annotation extraction and mesh decode. The rendering CLI depends only on the rendering graph. Python provides independent test checks, signature experiments, fixture wrapping and packaging.

The `web/` directory and the Electron entry point exercise interface workflows outside the Cargo workspace. The next shell trial uses the Rust renderer directly. Existing JavaScript workflows can inform interaction design and test scenarios.

## Proposed production boundaries

| Boundary | Ownership and data flow |
|---|---|
| Document service | Retain original byte source and immutable revision ID. Resolve pages, inherited boxes, rotations and permissions. Expose bounded, cancellable tasks by document ID. |
| Session and view | Store tab references and per-pane viewport state. Open the active document on demand. View rotations leave the document revision unchanged. Invalidate tiles by revision, page, rotation and scale. |
| Renderer | A backend returns a raster tile plus transform and color metadata. Scheduler caps bytes as well as tile count, prioritizes visible tiles and drops stale requests after zoom. CPU-rendered pixels can be presented without a GPU. |
| Editing and persistence | Represent edits as reversible commands. Check signature policy before previewing save. Serialize into a sibling temporary file, validate with an independent reader, sync and atomically replace on supported filesystems. Detect concurrent changes to the original. |
| Platform shell | File pickers, security-scoped bookmarks/SAF grants, print dialogs, accessibility, keychain, application lifecycle, installer and updates. Only the shell obtains user authorization for file access. |
| Optional services | OCR returns text/geometry; signing accepts an opaque key handle and returns revision evidence; model decoder returns bounded indexed meshes with units and transforms. Desktop workers can use OS process isolation. Mobile ships reviewed native code and initializes it lazily under platform constraints. |

## ADR 001 · CPU rendering is a baseline; engine selection is provisional

Accepted for spikes. Hayro permits a complete CPU path with a small Rust entry point. PDFium is the mature comparison backend and requires pinned native binaries and notices for every ABI. A platform PDF API is an alternative with differing output and editing semantics. Select the shipping engine only after corpus comparisons, font coverage, permissions and first-presented-frame tests. A software page renderer still requires a software-capable window presenter.

## ADR 002 · Preserve immutable originals and certify revisions explicitly

Accepted. lopdf full rewrite is convenient on a known unsigned fixture. Use incremental revisions only for permitted signed edits, with independent checks of cryptographic integrity, revision coverage, DocMDP, FieldMDP, and trust. Preserve unsupported or ambiguous files read-only. Flattening or re-signing a document changes its semantics. The lab restricts full rewrite to the exact fixture and exercises signed updates separately in Python. Production conflict detection and atomic save remain open.

## ADR 003 · Isolate optional representation and trust services

Accepted as a boundary. The reader dependency tree excludes OCR, CAD parsers and signing libraries. PRC/U3D preview is a negotiated capability by encoding and available tessellation. Keep poster fallback for unsupported content. Never infer units or precision from screen geometry. Alternatives include nanoPRC under AGPL or a commercial SDK, each requiring a project-level decision. An external process alone does not settle license compatibility.

## ADR 004 · Defer GUI and GPU selection

Proposed. Compare Slint's CPU backend, Iced's tiny-skia/wgpu options, egui integrations and thin platform-native mobile shells. The Android probe deliberately uses a native ImageView so it tests packaging independently of toolkit choice. Selection gates are keyboard/navigation, touch/IME, accessibility, print integration, GPU loss recovery and measured OS floor. The canvas mesh preview is a test instrument, not a decision to ship a browser shell.

## ADR 005 · Distribution and license decision

Use MPL-2.0 for the project's original source code. We considered MIT and Apache-2.0. MPL requires distributors to make changes to covered files available to recipients and permits separate modules under other terms. Distributors may charge for copies. CLIMER plans to offer official builds free of charge. For each release, provide recipients with a link to the matching source, retain third-party notices and review the store terms for the actual package. The workspace forbids Cargo publishing. See [repository setup](docs/REPOSITORY.md) for publication and naming decisions. A commercial SDK requiring royalties would conflict with the intended free distribution unless an acceptable license is demonstrated.
