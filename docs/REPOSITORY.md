# Repository setup

CLIMER maintains **PDF.** at [CLIMER-srl/pdf-dot](https://github.com/CLIMER-srl/pdf-dot). Store listing names require separate validation before release.

## License and repository checks

The original source code uses [MPL-2.0](../LICENSE). Keep the license and notice files for bundled dependencies and assets. Review the files in the release tree for local credentials, third-party fixtures and build output. The workspace ignores the lab, dependency caches and generated packages.

For each distributed build, link to the matching MPL-covered source from the release notes or the app. Check that every recipient can access it.

## Backlog and releases

The [GitHub issue tracker](https://github.com/CLIMER-srl/pdf-dot/issues) uses the stable IDs in [the backlog](ISSUES.md). Issue dependencies link to their corresponding GitHub issues. Priorities use labels and M0–M3 use GitHub milestones. Run `python tools/issues.py` to validate the local issue definitions. The importer skips existing issue IDs, including closed issues.

The [probe workflow](../.github/workflows/probes.yml) can be started from the Actions tab.

Before a release, verify third-party notices in each package and check that private security reporting is available.
