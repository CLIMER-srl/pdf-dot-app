# PDF. roadmap

## Next milestone

The three Rust spikes have [recorded results](docs/RESULTS.md). The project uses [MPL-2.0](LICENSE) for its original source. Store name validation belongs to platform qualification.

Run [PDF-02 through PDF-04](docs/ISSUES.md#pdf-02--define-offline-security-and-decoder-limits) before expanding the production editor. Build a minimal reading window that opens a local PDF through the Rust renderer, shows its first page and supports zoom. Test CPU presentation with GPU initialization disabled, then record startup, idle memory and time to the first presented page. Use keyboard navigation and a screen reader in the toolkit comparison. The Electron prototype provides workflows to compare during this trial.

## Milestones

| Milestone | Exit condition |
|---|---|
| M0 · Feasibility | Preserve three experiments and their evidence. Verify the MPL-2.0 notices and third-party licenses in the repository. Agree on the corpus, native library update path and memory limits. Evaluate Rust-backed rendering in a reading window with software presentation. |
| M1 · Reader and everyday editing | Reliable offline reader, standard annotations and forms, signed-file policy, accessible navigation and native printing. Qualify each OS and package individually. Publish only validated targets. |
| M2 · Optional local tools | Profile-based fill, OCR, certificate signatures, revision compare, split view and bounded model preview. Prove these services stay unloaded during ordinary reading. |
| M3 · Engineering and reach | Calibrated measurements, richer CAD interaction, assembly fidelity and an explicit legacy support decision. |

See [GitHub Issues](https://github.com/CLIMER-srl/pdf-dot-app/issues) for dependencies, acceptance criteria and tests. The [feature checklist](BACKLOG.md) records prototype coverage. Track progress in [GitHub milestones](https://github.com/CLIMER-srl/pdf-dot-app/milestones). Correct document semantics, security servicing and accessibility gate performance work.
