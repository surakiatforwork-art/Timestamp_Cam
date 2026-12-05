# Timestamp Cam for iOS 0.1.0 Alpha

Separate development branch: feature/ios, based on Android v1.7.1.
The GitHub Actions iOS Alpha IPA workflow builds an unsigned arm64 iPhoneOS app on a standard macOS runner. Extract the IPA from the artifact ZIP, then sign using your own Apple ID in Sideloadly. This is not a signed App Store package. No paid Apple membership is required for personal sideloading; free provisioning typically expires after seven days. Keep the same Apple ID and bundle identifier when refreshing. Never delete the app to refresh its signature if it contains important photos.

Targets: iOS/iPadOS 16+, portrait only for the first alpha.
- Shared React UI, Timestamp/RAW export, photo groups, trash and existing preview motion.
- AVFoundation physical lens discovery, camera preview, digital zoom, focus, exposure and torch, instant and quality capture.
- Native PhotoKit add-only permission; export is acknowledged only when the Photos write completes.
- Apple MapKit location picker and native search/geocoder; no Google Maps key for iOS.
- Vision open-palm recognition with hold and countdown, initially experimental.
- Existing IndexedDB library in WKWebView, not native SQLite; native storage migration, iOS memory benchmarks, physical hand calibration, volume button shutter and landscape support are not complete.
- Native camera and MapKit require device tests. The iOS update flow is manual sideloading, not Android APK update.

No iOS beta is promoted to Android latest release. Keep the Android main branch unchanged.
