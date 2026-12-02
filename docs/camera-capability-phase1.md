# Camera Capability Detection — Phase 1

Test build: Timestamp Cam 1.6.1 (version code 10601).
Base: feature/lens-font-selection 1.6.0, with the isolated Camera Lab experiment retained separately.

## Implementation
- Android Camera2 metadata scanner enumerates public camera IDs and explicitly disclosed physical IDs only. It never opens a camera or acquires an image.
- It records facing, focal lengths, active-area-adjusted sensor dimensions, logical physical IDs, flash, AF modes, AE target FPS ranges, preview/JPEG sizes and zoom range.
- Metadata is cached in app-private SharedPreferences for seven days, with a schema and OS fingerprint/incremental version key. Partial results are not cached. A manual scan and camera failure invalidate stale metadata. The Web layer also coalesces requests and avoids repeat scans in a running session.
- Automatic scanning is scheduled after the original WebView camera is ready. No camera pipeline changes, no new camera permissions, no second active camera.
- Settings > Manage app > Camera and lenses displays the inventory and explicit scan action. Camera2 metadata is a capability, not proof of successful opening. Approximate 35 mm equivalent focal length derives from diagonal sensor size and focal length. No optical claims based on zoom range or numeric ID.
- The live view shows the existing selector only when additional same-facing or ambiguous inputs are exposed by WebView. Normal front/back pairs use the existing switch-camera button. Opaque WebView IDs are not guessed from Camera2 IDs. The selector requests the actual WebView device ID.
- The engine remains WebView on all devices. A diagnostic indicates a candidate for additional Native testing, not a validated Native selection. Dual-engine integration is outside Phase 1.

## Physical-device results
Infinix X6856: earlier v1.6.0/Camera Lab observed two public IDs (0 back, 1 front), two WebView inputs, no physical children. v1.6.1 not tested on that device in this phase.
Galaxy Note9 SM-N960F, custom LineageOS (API 37): fresh install of 1.6.1, public IDs 0,1,2,50; no physical children or metadata warnings.

| WebView label | Confirmed active Camera2 ID | Facing | Approx. 35 mm equivalent |
|---|---|---|---|
| camera 0, facing back | 0 | rear | 26.4 mm |
| camera 3, facing back | 50 | rear | 51.5 mm |
| camera 1, facing front | 1 | front | 31.4 mm |
| camera 2, facing front | 2 | front | 25.4 mm |

All four opened successfully and yielded 1080x1920 live preview; IDs were observed in the camera service while the app owned the camera, not inferred from the label. This mapping is a test result for this ROM, not a universal mapping.
Manual scan 39.5 ms; cached call 39.9 ms including bridge overhead. Cache flag and scannedAt matched. The camera remained live through scan and panel checks. Settings were restored exactly after changing cameras. No photo files created/deleted by the physical-device tests. The cache test is same-process, not a complete OS-upgrade or hotplug test.
Default Android UI watermark font unchanged; actual capture-to-gallery latency and 100-frame stress on this build not measured. Browser regression uses simulated cameras. Additional device coverage, reliable per-device optical naming in live selector, physical child opening/validation, and integrated native fallback remain future work.

## Build verification
Web production build and Android debug build succeeded.
Targeted Playwright (camera capability, lens/font, device font, interaction and live overlay): 29 passed, 1 conditionally skipped.
