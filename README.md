# PDF.

Created by bigt92 · Maintained by CLIMER

**Pre-alpha** · A free, open-source PDF reader and editor in development for desktop and mobile. PDF. aims to run entirely offline, without telemetry, accounts or ads.

The Rust workspace contains three independent experiments. Use the supplied test PDF to try them. The [roadmap](ROADMAP.md) tracks the work toward a complete reader.

## What runs today

- **Rust rendering** produces CPU rasters with Hayro and can optionally try PDFium. The probe rendered the same control PDF on Windows x64, Windows x86 under WOW64 and Linux x64.
- **Rust editing** reopens a controlled PDF after permanent rotation, standard annotations and an AcroForm fill. A separate Python test checks which changes preserve existing certification signatures on signed fixtures.
- **Rust 3D extraction** decodes tested PRC and U3D meshes. A local preview demonstrates interactive orbit and reset for those fixtures.
- **Interface prototype** uses Electron, JavaScript and PDF.js to explore document navigation, page arrangement and editing workflows. It runs separately from the Rust workspace.

These are feasibility builds. The [results](docs/RESULTS.md) record the CLI benchmark, fixture coverage and platform checks. The benchmark measures first raster output before window presentation. Android has build evidence. Native Apple app builds and device tests are pending.

## Get started

With the pinned Rust toolchain from [rust-toolchain.toml](rust-toolchain.toml) and a native linker installed, run from the repository root:

```sh
cargo build --release --locked
cargo run --release --locked -p render-probe -- fixtures/control.pdf target/first-page.png
cargo test --release --locked
```

Cargo may fetch dependencies on the first run. Use the [spike reproduction guide](docs/REPRODUCE.md) for the offline build, test harnesses, software fallback and packaging recipes. The interface prototype has its own [local quick start](docs/REPRODUCE.md#interface-prototype).

## Where it goes next

The next milestone is a reading window connected to Rust. Open a local PDF, present and zoom its first page with a CPU fallback, and measure startup, memory and first visible page in the GUI. Select the toolkit using the [architecture criteria](ARCHITECTURE.md) and fixtures. Then expand the reader and editing features through the [roadmap](ROADMAP.md).

The release targets are Windows 10/11, macOS 12+, Linux, Android 8+ and iOS/iPadOS 17+. See the [platform gates](docs/PLATFORMS.md) for per-OS, per-architecture and packaging requirements.

## Contributing

[Contribution guide](CONTRIBUTING.md) · [Security](SECURITY.md) · [GitHub issues](https://github.com/CLIMER-srl/pdf-dot/issues) · [Release checks](docs/REPOSITORY.md)

## License

The project's original source code is licensed under the [Mozilla Public License 2.0](LICENSE). Third-party code and assets retain their own licenses and notices, including [PDF.js](web/vendor/pdfjs/LICENSE), its fonts, CMaps and codecs.

Official releases from CLIMER are intended to be free of charge. If you distribute a build, tell recipients how to obtain the corresponding MPL-covered source, including your changes. See [Mozilla's distribution guidance](https://www.mozilla.org/en-US/MPL/2.0/FAQ/).
