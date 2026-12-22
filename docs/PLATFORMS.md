# Target and store qualification

These are candidate release floors. See [the run report](RESULTS.md) for what actually ran.

| Target | Packaging and build intent | Minimum acceptance gate |
|---|---|---|
| Windows 10 and 11 | x64 per-user installer and portable ZIP. x86 for suitable Windows 10 systems / WOW64, native ARM64 for supported devices. Windows 11 itself requires a compatible 64-bit processor. | Clean install, upgrade, removal, portable settings, keyboard/assistive technology, printing and CPU fallback. Verify availability of security updates for the particular Windows 10 edition/ESU deployment. |
| Windows 7 / 8.1 | No public commitment. Rust lists separate win7 targets at lower support tiers. | Maintained parser, dependencies and security servicing end-to-end before reconsideration. |
| macOS 12+ | Universal Intel/Apple Silicon DMG. Sign hardened runtime, notarize and staple. Catalina/Big Sur remain research. | Load every binary on the claimed floor, validate Keychain, screen readers and system dialog integration. Test Intel and ARM separately. |
| Linux | AppImage, deb, rpm. Baseline Ubuntu 22.04 proposed, Fedora-family second baseline. x86_64 first, ARM64 follow-up. | Validate actual desktop, compositor, print system, fonts, portal and CPU mode. WSL is a Linux CLI test environment. |
| Android 8+ | API 26 minimum, ARM64 first. APK for sideload, AAB for Play. Bundle native modules in the application and initialize only when needed. | Current Play target for new phone/tablet apps is API 36. Verify 16 KB ELF and ZIP alignment, run with 4 KB and 16 KB page sizes, SAF, lifecycle and accessibility. No INTERNET permission. |
| iOS/iPadOS 17+ | Compile ARM64 native code ahead of time, embed it in the signed app. Use a 17.0 deployment target with current submission SDK, application sandbox and document picker. | Archive with Xcode 26+ and iOS/iPadOS 26+ SDK at this check date. Minimum deployment and build SDK are independent. Verify on device and through TestFlight. |

Sources: [Rust target tiers](https://doc.rust-lang.org/stable/rustc/platform-support.html), [Windows 11 specifications](https://www.microsoft.com/windows/windows-11-specifications), [Apple submission requirements](https://developer.apple.com/support/upcoming-requirements/), [Play target API](https://support.google.com/googleplay/android-developer/answer/11926878), [Android 16 KB guidance](https://developer.android.com/guide/practices/page-sizes).

Apple guideline 2.5.2 restricts downloaded executable feature code. Ship OCR/3D/signature code inside the reviewed app. Local language data must have documented provenance. Use platform-signed libraries and avoid JIT/document JavaScript. Review all third-party notices and the chosen license against distribution terms, particularly copyleft components. An OSI-approved project license, store approval and each dependency's distribution permissions are separate decisions. [Apple review guidelines](https://developer.apple.com/app-store/review/guidelines/), [Google Play policies](https://play.google.com/about/developer-content-policy/).

The 12-testers / 14-continuous-days gate applies to affected new personal Play accounts, with a separate application for production access. Organization enrollment has identity verification. Apple organization enrollment generally requires a D-U-N-S number. Membership, signing, privacy disclosures, age ratings, store metadata and review belong to the eventual owner. [Closed testing](https://support.google.com/googleplay/android-developer/answer/14151465), [Apple enrollment](https://developer.apple.com/programs/enroll/).

