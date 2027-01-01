# Repository setup

CLIMER maintains **PDF.** at [CLIMER-srl/pdf-dot-app](https://github.com/CLIMER-srl/pdf-dot-app). Store listing names require separate validation before release.

## License and repository checks

The original source code uses [MPL-2.0](../LICENSE). Keep the license and notice files for bundled dependencies and assets. Review the files in the release tree for local credentials, third-party fixtures and build output. The workspace ignores the lab, dependency caches and generated packages.

For each distributed build, link to the matching MPL-covered source from the release notes or the app. Check that every recipient can access it.

## Backlog and releases

The [GitHub issue tracker](https://github.com/CLIMER-srl/pdf-dot-app/issues) tracks current work. [The original import](ISSUES.md) defines PDF-01 through PDF-26. Follow-up issues live on GitHub. Issue dependencies link to their corresponding GitHub issues. Priorities use labels and M0–M3 use GitHub milestones. Run `python tools/issues.py` to validate the local issue definitions. The importer skips existing issue IDs, including closed issues.

The [probe workflow](../.github/workflows/probes.yml) can be started from the Actions tab.

## Reader verification

Run the reader workflows from the Actions tab or with GitHub CLI from this checkout.

```sh
gh workflow run desktop.yml --ref main
gh workflow run mobile.yml --ref main -f platform=both
```

The [desktop workflow](../.github/workflows/desktop.yml) packages Windows x64, x86 and ARM64, Linux x64 and ARM64, and universal macOS. It opens a generated PDF on each target, including an Intel Mac using the DMG made on Apple Silicon. Windows tests use the portable ZIP. Linux tests extract the AppImage. The workflow builds the installers, DEBs and RPMs without installing them.

The manual run verifies 13 packages and produces `verified-checksums/SHA256SUMS`. Use the checksums from the same run as the packages. The publish job only runs on a version tag matching `package.json` after verification and the Intel check succeed. It creates a prerelease. Windows builds are unsigned and the macOS DMG is not notarized.

The [mobile workflow](../.github/workflows/mobile.yml) also accepts `platform=android` or `platform=ios`. Android runs an offline open and share test on an emulator. XCTest runs on both an iPhone and an iPad simulator and uploads separate result bundles. The tests present UIKit panels and simulate user selections through their delegates. They do not operate an external file provider.

Before a release, verify third-party notices in each package and check that private security reporting is available.
