import { Capacitor } from '@capacitor/core';
import type { Settings, PresetSize, CameraLensPreference, CameraLensPreferences } from '../types';

const SETTINGS_KEY = 'timestamp-settings';

export const GESTURE_HOLD_MIN=200;
export const GESTURE_HOLD_MAX=1000;
export const GESTURE_HOLD_STEP=50;
export const GESTURE_HOLD_DEFAULT=300;
export function normalizeGestureHold(value:unknown):number{
    return typeof value==='number'&&Number.isFinite(value)?Math.max(GESTURE_HOLD_MIN,Math.min(GESTURE_HOLD_MAX,Math.round(value/GESTURE_HOLD_STEP)*GESTURE_HOLD_STEP)):GESTURE_HOLD_DEFAULT;
}
export const GESTURE_COUNTDOWN_MIN=1;
export const GESTURE_COUNTDOWN_MAX=3;
export const GESTURE_COUNTDOWN_STEP=.05;
export const GESTURE_COUNTDOWN_DEFAULT=1.40;
export const GESTURE_CONFIDENCE_DEFAULT=35;
export function normalizeGestureCountdown(value:unknown):number{
    return typeof value==='number'&&Number.isFinite(value)?Math.max(GESTURE_COUNTDOWN_MIN,Math.min(GESTURE_COUNTDOWN_MAX,Math.round(value*20)/20)):GESTURE_COUNTDOWN_DEFAULT;
}

// Available preset sizes (portrait and landscape)
export const PRESET_SIZES: PresetSize[] = [
    // Portrait
    { label: 'Full HD+ (1080×2340)', width: 1080, height: 2340, orientation: 'portrait' },
    { label: 'Full HD (1080×1920)', width: 1080, height: 1920, orientation: 'portrait' },
    { label: 'HD (720×1280)', width: 720, height: 1280, orientation: 'portrait' },
    { label: 'Square (1080×1080)', width: 1080, height: 1080, orientation: 'portrait' },
    // Landscape
    { label: 'Full HD+ (2340×1080)', width: 2340, height: 1080, orientation: 'landscape' },
    { label: 'Full HD (1920×1080)', width: 1920, height: 1080, orientation: 'landscape' },
    { label: 'HD (1280×720)', width: 1280, height: 720, orientation: 'landscape' },
    { label: 'Square (1080×1080)', width: 1080, height: 1080, orientation: 'landscape' },
];

export const DEFAULT_SETTINGS: Settings = {
    cameraDeviceId: null,
    cameraFacingMode: 'environment',
    cameraLensPreferences: { environment: null, user: null },
    cameraEngine: Capacitor.isNativePlatform()?"native":"webview",
    nativeCaptureMode: "instant",
    gestureRecognitionEnabled: Capacitor.getPlatform()!=="ios",
    gestureCountdownSeconds: GESTURE_COUNTDOWN_DEFAULT,
    gestureConfidencePercent: GESTURE_CONFIDENCE_DEFAULT,
    gestureHoldMs: GESTURE_HOLD_DEFAULT,
    nativeLensPreferences: { environment: null, user: null },
    globalTimeMode: 'now',
    globalCustomTime: new Date().toISOString(),
    timestampFormat: 'sample-overlay',
    outputMode: 'original',
    presetSize: { w: 1080, h: 2340 },
    presetOrientation: 'portrait',
    fitMode: 'cover',
    overlayPosition: 'TR',
    overlayPadding: 26,
    overlayFontFamily: 'android-ui',
    overlayFontWeight: 400,
    overlayStrokeWidth: 0.4,
    overlayFontHeightScale: 1.05,
    fontMode: 'auto',
    fontAutoScale: 1.1,
    fontFixedPx: 32,
    locationEnabled: true,
    locationMode: 'gps',
    showLatLng: false,
    showAddress: false,
    showSubdistrict: false,
    showDistrict: true,
    showProvince: true,
    showRemark: true,
    defaultRemark: '',
    latitude: null,
    longitude: null,
    cachedAddress: null,
    locationDetails: null,
    timeFrame: { x: 0.08, y: 0, width: 0.92, height: 0.16 },
    locationFrame: { x: 0.5640195355197868, y: 0.06735555013020833, width: 0.4359804644802132, height: 0.42147104899088544 },
    timeTextAlignment: { horizontal: 'right', vertical: 'top' },
    locationTextAlignment: { horizontal: 'right', vertical: 'top' },
    autoTrashAfterDownload: false,
    showLog: false,
};

export function loadSettings(): Settings {
    try {
        const saved = localStorage.getItem(SETTINGS_KEY);
        if (saved) {
            const parsed = JSON.parse(saved);
            const facing = parsed.cameraFacingMode === 'user' ? 'user' : 'environment';
            const valid=(value:unknown):CameraLensPreference|null=>{
                if(!value||typeof value!=='object')return null;
                const p=value as Partial<CameraLensPreference>;
                return typeof p.id==='string'&&p.id.length>0&&p.id.length<=512
                    ? {id:p.id,label:typeof p.label==='string'?p.label.slice(0,512):''}:null;
            };
            const preferences:CameraLensPreferences={environment:valid(parsed.cameraLensPreferences?.environment),user:valid(parsed.cameraLensPreferences?.user)};
            // Migrate the previous single selection only when the per-side store does not exist.
            if(!parsed.cameraLensPreferences)preferences[facing]=valid({id:parsed.cameraDeviceId,label:''});
            return { ...DEFAULT_SETTINGS, ...parsed, gestureHoldMs:normalizeGestureHold(parsed.gestureHoldMs), gestureConfidencePercent:Number.isFinite(parsed.gestureConfidencePercent)?Math.max(20,Math.min(90,Math.round(parsed.gestureConfidencePercent))):GESTURE_CONFIDENCE_DEFAULT, gestureCountdownSeconds:normalizeGestureCountdown(parsed.gestureCountdownSeconds), cameraDeviceId: preferences[facing]?.id??null, cameraFacingMode: facing, cameraLensPreferences:preferences, cameraEngine:!Capacitor.isNativePlatform()?"webview":parsed.cameraEngine==="webview"?"webview":"native", nativeCaptureMode:parsed.nativeCaptureMode==="quality"?"quality":"instant", nativeLensPreferences:{environment:valid(parsed.nativeLensPreferences?.environment),user:valid(parsed.nativeLensPreferences?.user)}, globalTimeMode: 'now', locationMode: parsed.locationMode ?? (parsed.latitude != null && parsed.longitude != null ? 'manual' : 'gps') };
        }
    } catch (e) {
        console.error('Failed to load settings:', e);
    }
    return { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings: Settings): void {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {
        console.error('Failed to save settings:', e);
    }
}

export function resetSettings(): void {
    localStorage.removeItem(SETTINGS_KEY);
}
