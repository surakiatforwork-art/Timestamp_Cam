# Native Camera Lab — experiment 0.1
Base: Timestamp Cam v1.6.0 (aa5278c). Lab is a separate Android application
(`com.example.timestamp.cameralab`), never an upgrade to the main app. No
location/storage/network permission, no access to the main app's library, no saved photos.
Build: `cd android; .\gradlew.bat :camera-lab:assembleDebug --offline`.
Grant camera permission normally and open the lab. Select an advertised camera.
The benchmark button runs five warm opens and 100 sequential JPEG requests in memory.
Do not infer optical lenses from digital zoom range; no private/hidden camera IDs are used.

## Device results
Infinix X6856, Android API 36, main app 1.6.0.
System camera service reported five devices, two normal devices.
CameraManager.getCameraIdList returned 0 (back) and 1 (front).
Both physical ID sets were empty. Back focal length 5.56 mm, zoom [1,15];
front focal length 2.87 mm, zoom [1,4]. Both reported hardware level FULL (1).
Both public camera IDs opened successfully.

## Measurements
| Metric | WebView v1.6.0 | Native lab |
|---|---:|---:|
| Warm reopen median | 490 ms first run; 508.1 ms repeat | 383.2 ms |
| Warm reopen p95 | 612.8 ms first run; 528.9 ms repeat | 415.1 ms |
| Preview frame rate | 25.0 displayed video frames/s, repeat | 24.7 sensor results/s |
| UI frame interval median/p95 | 16.6/16.7 ms | 16.6/16.6 ms |
| JPEG operation median/p95 | 60.7/72.3 ms (20 existing-frame encodes, repeat) | 251.4/282.9 ms (100 still captures) |
| JPEG maximum | 88.7 ms repeat | 429.6 ms |
| Native capture count | N/A | 100/100 completed |
| App process PSS snapshot | 364887 KiB (first run) | 110980 KiB |

Main preview 1080x1920, canvas cover crop 1080x1440. Native preview
1920x1080, JPEG 1440x1080. The initial native open (while transitioning
from main app) was 1511 ms; not a cold-app comparison. Native warm-open
measurement is from camera open to first capture completion (excludes
reopen delay), WebView from UI toggle to ready video. These differ.
Native requests fresh still JPEGs from Camera2; WebView samples an already
available video frame then encodes it. Neither measurement includes
stamping, database, disk save, thumbnails, or animation. Frame-rate counters
differ; native sensor cadence does not guarantee presented frames.
PSS and UI intervals compare different workloads, not integrated engines.
No proof of faster end-to-end capture or reduced RAM in Timestamp Cam.

## Decision
No additional public lens on this device. Keep production camera engine
unchanged; isolate lab on experiment branch. Full dual-engine integration
is not implemented. Test another device with public auxiliary cameras or
logical multi-camera support before integration. If beneficial, validate
orientation/crop/mirroring, focus/torch, lifecycle and fallback, live stamp,
original file persistence, end-to-end shutter-to-gallery latency, thermal
behavior and old UI regression before enabling any new engine.
Main app returned to foreground, original settings and gallery count
unchanged in WebView baseline tests, version 1.6.0 retained.
