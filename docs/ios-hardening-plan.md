# Timestamp Cam iOS — hardening and release gates

Date: 2026-12-12. Scope: isolated feature/ios-hardening branch; retain feature/ios baseline. Stable Android main and both CVS deployments must remain unchanged.

## Baseline audit
- Previous native alpha: a92dc04, based on Android 1.7.1. GitHub Actions run 47531521267 succeeded in building an unsigned arm64 IPA; physical installation and device behavior have not been established by that build.
- Android main is at 4f44933 (v1.7.3); CVS web source is at 844eab1. Bring across compatible features selectively; do not replace iOS-specific AVFoundation, PhotoKit or MapKit bridges with Android implementations.
- Current target iOS/iPadOS 16+, portrait-only device UI, output orientation independently selectable. Maintain bundle identifier and signing continuity for sideload updates.

## Phase 1: geometry, lifecycle, failure isolation
- Use one image-space overlay calculation for iOS live display, saved preview and export; use measured CSS-point rectangles for AVFoundation layer placement. Original camera composition is 3:4; cover follows the selected preset and contain retains 3:4 with letterbox. Do not stretch the preview.
- Port the tested standard/custom aspect-ratio picker. Preserve current preset dimensions, existing photos and preferences.
- Guard stale video frames and photo delegate callbacks using output identity and capture IDs. Wait for a real first frame before reporting camera ready. Bound asynchronous quality capture; reject a cancelled/failed capture exactly once.
- Release camera on background; dispatch native resume even if the suspended web process missed pause. Cancel delayed restarts when another pause occurs. Handle native runtime error and interruption-ended notifications.
- Serialize iOS batch export and use the compatible DOM canvas encoder rather than depending on OffscreenCanvas. Require PhotoKit success before reporting save success or auto-trash. Keep Android paths isolated.
- Test the JS bridge contract with mocked native plugins in Chromium/WebKit. The test is not AVFoundation/PhotoKit hardware validation.

## Priority risks and release gates
| Risk | Required mitigation and acceptance criteria |
| --- | --- |
| P0 original files or library lost after crash, low storage, signing refresh or WebKit process termination | Introduce durable Application Support storage with atomic file writes, metadata transaction/journal, stable IDs and integrity checks. Migrate existing IndexedDB originals, order, groups and trash idempotently; verify file size/hash and record count before switching readers; never remove old database during migration. Export/restore backup; recover interrupted writes. Test with injected failure before/after each commit and a forced restart. Keep original bytes on failed export. |
| P0 permission denied, camera interruption, lens switch race, app background | Test camera authorization denied/revoked and granted again, native capture readiness, stale callbacks, timeout, front/rear mirroring, physical lens availability, repeated background/foreground and incoming system UI. Never show an old frame as a new photo. If native path fails, retain user choice and use a bounded, visible fallback; avoid repeated permission prompts. |
| P0 Photos export false confirmation | Exercise add-only permission, restricted/denied access, partial batch failure, empty/full storage and repeated taps. A rejected/unknown save must never auto-trash the source; successful IDs only. No automatic retry after a possibly committed save. Prefer file-based transfer to avoid large base64 bridges; preserve the exact output resolution and format. |
| P1 iOS 16 memory pressure and large HEIC/JPEG/PNG | Measure real low-memory device footprint. Avoid holding multiple decoded originals, keep preview cache bounded by bytes, close bitmaps and zero canvases, avoid parallel full-resolution writes. Test high-resolution, rotated EXIF, iCloud Photos and cancellation. If older engine cannot decode/render a requested size, give an actionable error or an explicit user-approved conversion; no silent quality reduction. |
| P1 inconsistent camera crop, scale, safe areas and timestamp | Compare native preview rectangle, overlay glyph pixel bounds, saved canvas and export dimensions for 4:3, 16:9, 1:1, 19.5:9, custom, cover and contain. Test DPR 2/3, front/rear and iPhone/iPad screen sizes; preserve zoom and selected lens. Verify Thai and English glyphs, long addresses, text alignments, padding and small frames. |
| P1 GPS and map | Denied/restricted/approximate location, disabled GPS, stale fix, no network, geocoder rate limit, cancel picker and return to app. Do not fabricate coordinates or lose photo when location unavailable. |
| P1 WebKit process killed or UI frozen | Recover safely after process termination through supported Capacitor/WKWebView lifecycle; reopen persisted records and avoid auto-replaying capture or export. Diagnostics must not contain image bytes, precise GPS, tokens or private filenames. |
| P2 optional features | Vision gesture remains OFF by default on iOS. Validate false positives, thermal/battery effects and device capability before enabling by default. Haptics must be optional; hardware volume shutter and landscape device UI remain out of initial stable scope until verified. |

## Phase 2: protect storage and memory before expanding feature parity
Design native durable storage and migration/recovery tests first. Address HEIC and iCloud import, file-based PhotoKit export, native camera lifecycle/retry state, byte-budgeted preview cache and explicit storage failure messages. Then port remaining selected Android 1.7.2/1.7.3 UX refinements such as preview drawer snap and iOS-appropriate haptics.

## Verification levels
1. Static: clean tracked diff, TypeScript production build, bridge method contract check, Swift compile on macOS, existing regression suites and iOS preflight tests.
2. Simulator: boot/install/launch, storage, UI layout, safe areas, mocked camera states, background/foreground and failure injection. A simulator does not prove physical camera or PhotoKit behavior.
3. Device: iPhone 8 Plus on iOS 16 class and iPad mini 5 class, plus a modern iPhone if available. One consolidated smoke session: install/update in place, take and import photos, check both camera directions, inspect previews, export JPEG/PNG/RAW and partial failure, test permissions/GPS, interrupt and resume, relaunch with original files intact. Include a large library and a repeated-capture/export session.
4. Release: only label stable after P0 risks are closed with evidence, native build passes, device smoke passes, and rollback/backup documented. CI-produced unsigned IPA is a development artifact, not a signed App Store package or proof of successful sideloading.

## Reference
Apple AVFoundation session notifications: https://developer.apple.com/documentation/avfoundation/avcapturesession
Apple PhotoKit change acknowledgement: https://developer.apple.com/documentation/photos/phphotolibrary/performchanges(_:completionhandler:)
WebKit Safari 16 CSS container units: https://webkit.org/blog/13152/webkit-features-in-safari-16-0/
WebKit older canvas size limitation: https://bugs.webkit.org/show_bug.cgi?id=271002

## Phase 1 checkpoint
- TypeScript/Vite production build passed. Existing bundle-size warning remains.
- 96 geometry combinations (6 ratios x 2 fit modes x 4 viewport sizes x 2 browser engines), with native bridge rectangle comparison and overlay/export pixel checks, passed.
- Mock camera resume, injected storage failure retention, and partial PhotoKit failure isolation passed in both engines. Chromium normal IndexedDB capture passed.
- BLOCKER: Windows WebKit normal IndexedDB Blob write returned UnknownError (Error preparing Blob/File data to be stored in object store). The test intentionally remains failing (1 passed, 1 failed overall). This is not proof of failure on physical iOS, but is a reason to prioritize durable native storage before a release.
- Native camera writes an atomic recovery JPEG in Documents/Timestamp Recovery, released only after confirmed library insertion. Failed writes retain the JPEG; automatic reimport and metadata sidecar are not implemented. Recovery has been tested via mock release calls, not iOS Files app.
- CI on feature/ios-hardening compiles Swift but does not upload an installable IPA. Native compile, device camera and storage, signing and upgrade are separate gates.

## Physical alpha feedback and targeted regression checkpoint
- User reported two problems on the first installed IPA: watermark displaced/clipped on the right (same symptom as prior CVS web), and app termination when switching cameras.
- The iOS overlay now explicitly sizes the source/overlay rectangles as percentages of the measured image frame. The prior unified image-space renderer stays in place. Preserve stored frame/alignment settings.
- Switch path: skip the native snapshot animation on iOS, reject reentrant selection, validate session preset and output additions sequentially, prefer supported YUV pixel formats, clamp zoom to available device range, and serialize old preview detach/new preview attach with camera session teardown. Drain frame callbacks; validate JPEG support and photo priority. These mitigate plausible crash paths; exact cause is not confirmed without a device crash report.
- Focused mock-native preflight passed: Chromium and WebKit, DPR 2 and 3, 10 front/rear switches per context (40 total), double-clicks produce one start, zero transition snapshots, Thai/right-aligned text pixel bounds for both layers on four viewport sizes. These are JS/Canvas bridge tests, not AVFoundation hardware tests.
- Existing IndexedDB Blob compatibility blocker remains open. No IPA promotion before storage and real-device gates. Previous hardening Swift CI run 48948001915 passed; Swift changes in this checkpoint require a new build.

## 0.1.1 Alpha testing release
- User explicitly approved packaging and publishing a new IPA after the two reported regressions were addressed. The artifact gate is reopened on the hardening branch for an unsigned, opt-in prerelease only. This does not close the physical-device or IndexedDB storage gates for a stable release.
- Native Swift CI for commit 1922957 succeeded (run 48948805259). Version/build increment to 0.1.1/2, bundle identifier unchanged. Android main and latest release remain untouched.
