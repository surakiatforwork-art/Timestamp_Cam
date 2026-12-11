import { Capacitor, registerPlugin } from '@capacitor/core';

interface DeviceFeedbackPlugin {
    setShutterEnabled(options: { enabled: boolean }): Promise<void>;
    setCameraKeepScreenOn(options:{enabled:boolean}):Promise<void>;
    drawerSnap(): Promise<void>;
    vibrate(options: { duration: number }): Promise<void>;
}

const DeviceFeedback = registerPlugin<DeviceFeedbackPlugin>('DeviceFeedback');

export function vibrateForCapture(): void {
    if (Capacitor.isNativePlatform()) {
        void DeviceFeedback.vibrate({ duration: 35 }).catch(() => navigator.vibrate?.(35));
        return;
    }
    navigator.vibrate?.(35);
}

export function vibrateForTick(): void {
    if (Capacitor.isNativePlatform()) void DeviceFeedback.vibrate({ duration: 8 }).catch(() => {});
    else navigator.vibrate?.(8);
}
// Android's native view haptics respect the system touch-feedback setting.
export function vibrateForDrawerSnap(): void {
    if(Capacitor.getPlatform()==='android')void DeviceFeedback.drawerSnap().catch(()=>{});
    else navigator.vibrate?.(8);
}
export function setHardwareShutter(enabled: boolean): void {
    if (Capacitor.isNativePlatform()) void DeviceFeedback.setShutterEnabled({ enabled }).catch(() => {});
}

export function setCameraKeepScreenOn(enabled:boolean):void {
    if(Capacitor.isNativePlatform())void DeviceFeedback.setCameraKeepScreenOn({enabled}).catch(()=>{});
}
