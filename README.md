# <img src="web/reader-icon.svg" width="40" height="40" alt="" align="absmiddle"> PDF.

[![Pre-alpha](docs/assets/status.svg)](ROADMAP.md) [![MPL-2.0](docs/assets/license.svg)](LICENSE)

Created by bigt92 · Maintained by CLIMER

**PDF.** is a free, open-source, privacy-first PDF reader and editor for desktop and mobile.

Offline by design. No accounts. No ads. No telemetry.

## Current development status

**PDF. is in pre-alpha.** The desktop prototype uses Electron, JavaScript, PDF.js and pdf-lib. It serves as the functional baseline for the planned integration of a shared Rust core. The [Rust experiments](#rust-experiments) currently run separately from the reader.

Use trusted test documents and keep the originals. Start with the [sample PDF](fixtures/control.pdf). See [Security](SECURITY.md) for document handling and reporting guidance.

![The reader showing a sample walking guide in page-fit mode with the navigation and annotation tools visible](docs/assets/reader.png)

## Try the reader

Open PDFs in tabs, restore a session, search across pages, add annotations and rearrange pages.

From the repository root, use Node.js 24 and npm. The first install downloads dependencies.

```sh
npm ci
npm run build
npm run desktop
```

For the browser version, run `npm start` after building and open [127.0.0.1:4173](http://127.0.0.1:4173). For tests, run `npm test`. The [test guide](docs/REPRODUCE.md#interface-prototype) covers browser requirements.

Explore the [feature checklist](BACKLOG.md) or browse the [verification workflows](.github/workflows).

## Platform checks

These results come from CI runs before the repository migration. This repository includes the workflows needed to repeat them.

| Platform | Verified in CI | Remaining checks |
| --- | --- | --- |
| Windows x64, x86 and ARM64 | Opened a test PDF in the portable build | Installer behavior and signing |
| macOS on Intel and Apple silicon | Opened a test PDF using the universal DMG | Notarization and minimum OS version |
| Linux x64 and ARM64 | Opened a test PDF from the extracted AppImage | DEB and RPM installation |
| Android | Opened and shared a PDF on an emulator | Physical devices and store distribution |
| iOS and iPadOS | Tested the reader on iPhone and iPad simulators | Physical devices, external file providers and store distribution |

These checks cover specific test environments. See [verification details](docs/REPOSITORY.md#reader-verification) and [OS targets](docs/PLATFORMS.md) for the release requirements.

## Rust experiments

- **Rust rendering** produces CPU rasters with Hayro and can optionally try PDFium. The probe rendered the same control PDF on Windows x64, Windows x86 under WOW64 and Linux x64.
- **Rust editing** reopens a controlled PDF after permanent rotation, standard annotations and an AcroForm fill. A separate Python test checks which changes preserve existing certification signatures on signed fixtures.
- **Rust 3D extraction** decodes tested PRC and U3D meshes. A local preview demonstrates interactive orbit and reset for those fixtures.

Install the [pinned Rust toolchain](rust-toolchain.toml) and a native linker, then run these commands from the repository root.

```sh
cargo build --release --locked
cargo run --release --locked -p render-probe -- fixtures/control.pdf target/first-page.png
cargo test --release --locked
```

Cargo may fetch dependencies on the first run. The [benchmark results](docs/RESULTS.md) measure time to the first raster, before the page appears in a window. The [reproduction guide](docs/REPRODUCE.md) covers offline builds, test fixtures and software fallback.

## Where it goes next

The next milestone is a reading window connected to Rust. Open a local PDF, present and zoom its first page with a CPU fallback, and measure startup, memory and first visible page in the GUI. Select the toolkit using the [architecture criteria](ARCHITECTURE.md) and fixtures. Then expand the reader and editing features through the [roadmap](ROADMAP.md).

## Contributing

[Contribution guide](CONTRIBUTING.md) · [Security](SECURITY.md) · [GitHub issues](https://github.com/CLIMER-srl/pdf-dot-app/issues) · [Release checks](docs/REPOSITORY.md)

## License

The project's original source code is licensed under the [Mozilla Public License 2.0](LICENSE). Third-party code and assets retain their own licenses and notices, including [PDF.js](web/vendor/pdfjs/LICENSE), its fonts, CMaps and codecs.

Official releases from CLIMER are intended to be free of charge. If you distribute a build, tell recipients how to obtain the corresponding MPL-covered source, including your changes. See [Mozilla's distribution guidance](https://www.mozilla.org/en-US/MPL/2.0/FAQ/).
