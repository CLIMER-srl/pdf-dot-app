# Security and document integrity

## Reporting a vulnerability

PDF. is in pre-alpha. Use trusted test files and keep a separate copy of the original. No production release is supported yet.

[Report a vulnerability privately through GitHub](https://github.com/CLIMER-srl/pdf-dot-app/security/advisories/new). You can also open **Security → Advisories → Report a vulnerability**. Keep security reports and reproducing files out of public issues and pull requests.

Please include the following details in your private report.

- The affected commit, operating system and reader or browser version.
- Steps to reproduce the problem using a synthetic document.
- What you expected, what happened and the potential impact.

Remove personal information, credentials, signing keys and customer data from examples, logs and screenshots before sharing them. If a sensitive document is the only known trigger, describe the issue without attaching the file.

## Security requirements

The reader must operate offline with zero telemetry, accounts, advertisements or background services. Disable document JavaScript, launch actions, external references and automatic attachment execution. Allocate budgets for expanded streams, pages, pixels, meshes and nested objects. The prototype file-size and raster checks do not constrain every third-party decoder allocation. Isolate input processing and enforce time/memory limits before accepting arbitrary files.

Keep the original intact when validation or permission analysis is incomplete. A certificate signature, a drawn signature, signature integrity, signer trust and permission to edit are distinct facts. Report each separately. Clearing a signature or flattening forms requires a separate user action. Never claim offline revocation status when evidence is unavailable.

Production profiles require OS-backed key storage, authenticated encryption and an explicit clear/lock path. Exclude form values, filenames, PDF text and certificate details from diagnostic logs. Verify native binaries, build inputs, notices and security updates separately for each distribution.

