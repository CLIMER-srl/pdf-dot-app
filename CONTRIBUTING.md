# Contributing

Run the relevant checks from the [spike reproduction guide](docs/REPRODUCE.md). Use generated fixtures or document redistribution permission and SHA-256 for third-party data. Keep client PDFs, certificates and keys outside version control.

Keep rendering, document mutations and model decoding in their respective Rust crates. Treat changes to the Electron prototype as interface experiments. For a change to save behavior, include before/after object checks, appearance checks and the signed-file decision. For a renderer change, record engine version, OS, cache condition, input and pixel dimensions.

Describe what ran locally, what failed and which platforms still require equipment. Include a regression fixture where a bug fixes previously untested behavior. Use a fresh lab output directory for each run. Track dependencies in [GitHub Issues](https://github.com/CLIMER-srl/pdf-dot-app/issues). Update the [feature checklist](BACKLOG.md) with the environments you verified. Write public documentation in English.

Submit original code under [MPL-2.0](LICENSE). Keep third-party licenses and notices with their files and document the origin of any bundled assets. Include the SPDX identifier `MPL-2.0` in new first-party source files where the format supports comments.
