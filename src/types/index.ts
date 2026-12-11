export interface LocationDetails {
    subdistrict: string | null;
    district: string | null;
    province: string | null;
}

export interface OverlayFrame {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface OverlayTextAlignment {
    horizontal: 'left' | 'center' | 'right';
    vertical: 'top' | 'middle' | 'bottom';
}

// Original image and metadata stored durably by Android, or IndexedDB in a browser.
export interface PhotoRecord {
    id: string;
    baseBlob: Blob;
    width: number;
    height: number;
    // Provenance for byte-exact, metadata-safe RAW export of normalized JPEGs.
    sourceJpegQuality?: number;
    // Optional 1x camera dimensions preserve normalized stamp size after digital crop.
    overlayReferenceWidth?: number;
    overlayReferenceHeight?: number;
    createdAtISO: string;
    timeMode: 'now' | 'custom';
    timeValueISO: string;
    sourceName: string;
    // Capture provenance: the stored pixels are already mirrored. Never flip again at render time.
    fromFrontMirror: boolean;
    locationLatitude?: number | null;
    locationLongitude?: number | null;
    locationAddress?: string | null;
    locationDetails?: LocationDetails | null;
    remark?: string;
}

// Runtime photo with object URL
export type LibraryRecord = Omit<PhotoRecord, "baseBlob"> & { baseBlob?: Blob; thumbnailBlob?: Blob };
export interface Photo extends Omit<LibraryRecord, "thumbnailBlob"> {
    thumbUrl: string;
}

// Removed photos remain stored until the user explicitly deletes them permanently.
export interface TrashRecord extends PhotoRecord {
    deletedAtISO: string;
}

export interface TrashPhoto extends Photo {
    deletedAtISO: string;
}

// Preset size option
export interface PresetSize {
    label: string;
    width: number;
    height: number;
    orientation: 'portrait' | 'landscape';
}

export type OverlayFontFamily =
    | 'android-ui'
    | 'noto-thai-ui'
    | 'noto-thai-looped-ui'
    | 'system-sans'
    | 'arialmt'
    | 'legacy-serif'
    | 'legacy-monospace'
    | `device:${string}`;

export type CameraFacing = 'environment' | 'user';
export interface CameraInput { id: string; label: string; facing?: CameraFacing; sourceLabel?: string; opticalZoom?: number; equivalentFocalMm?: number; nativeId?: string }
export interface CameraLensPreference { id: string; label: string }
export type CameraLensPreferences = Record<CameraFacing, CameraLensPreference | null>;

export type TimestampFormat = 'thai-verbose' | 'iso' | 'sample-overlay';

// App settings stored in localStorage
export interface Settings {
    // Camera preference (null preserves automatic camera selection).
    cameraDeviceId: string | null;
    cameraFacingMode: CameraFacing;
    cameraLensPreferences: CameraLensPreferences;
    cameraEngine: "webview" | "native";
    nativeCaptureMode: "instant" | "quality";
    gestureRecognitionEnabled: boolean;
    gestureCountdownSeconds: number;
    gestureConfidencePercent: number;
    gestureHoldMs: number;
    nativeLensPreferences: CameraLensPreferences;

    // Time
    globalTimeMode: 'now' | 'custom';
    globalCustomTime: string;

    // Format
    timestampFormat: TimestampFormat;

    // Output
    outputMode: 'original' | 'preset';
    presetSize: { w: number; h: number };
    presetOrientation: 'portrait' | 'landscape';
    fitMode: 'contain' | 'cover';

    // Overlay
    overlayPosition: 'TR' | 'TC' | 'TL' | 'BR' | 'BC' | 'BL';
    overlayPadding: number;
    overlayFontFamily: OverlayFontFamily;
    overlayFontWeight: number;
    overlayStrokeWidth: number;
    overlayFontHeightScale: number;
    fontMode: 'auto' | 'fixed';
    fontAutoScale: number;
    fontFixedPx: number;

    // Location
    locationEnabled: boolean;
    locationMode: 'gps' | 'manual';
    showLatLng: boolean;
    showAddress: boolean;
    showSubdistrict: boolean;
    showDistrict: boolean;
    showProvince: boolean;
    showRemark: boolean;
    defaultRemark: string;
    latitude: number | null;
    longitude: number | null;
    cachedAddress: string | null;
    locationDetails: LocationDetails | null;

    // Frame coordinates are stored as fractions of the rendered image size.
    timeFrame: OverlayFrame;
    locationFrame: OverlayFrame;
    timeTextAlignment: OverlayTextAlignment;
    locationTextAlignment: OverlayTextAlignment;

    autoTrashAfterDownload: boolean;

    // Log
    showLog: boolean;
}

// Toast message
export interface ToastMessage {
    id: string;
    message: string;
    type: 'success' | 'error' | 'info';
}

// Camera status
export type CameraStatus = 'off' | 'starting' | 'ready' | 'error' | 'denied';

// Modal type
export type ModalType = 'none' | 'preview' | 'settings' | 'map' | 'trash' | 'batch';

// Download file type
export type DownloadFormat = 'jpeg' | 'png';
export type ExportMode = 'stamp' | 'raw';
