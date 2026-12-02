import { useRef, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import { log } from '../lib/logger';
import { Camera } from '@capacitor/camera';
import { cameraFacing, listCameraInputs, resolveRememberedCamera } from '../lib/cameraInputs';
import { invalidateCapabilities } from '../lib/cameraCapabilities';

export function useCamera(controller = false) {
    const { state, dispatch, showToast, videoRef } = useApp();
    const generation = useRef(0);
    const streamRef = useRef<MediaStream | null>(null);
    const shouldRefreshOnResumeRef = useRef(false);
    const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const { cameraOn, facingMode, torchOn, cameraStatus } = state;
    const { cameraDeviceId, cameraFacingMode, cameraLensPreferences } = state.settings;
    const preferencesRef=useRef(cameraLensPreferences);
    preferencesRef.current=cameraLensPreferences;

    // Request camera permission using Capacitor
    const requestCameraPermission = useCallback(async (): Promise<boolean> => {
        try {
            const status = await Camera.checkPermissions();

            if (status.camera === 'granted') {
                return true;
            }

            if (status.camera === 'prompt' || status.camera === 'prompt-with-rationale') {
                const result = await Camera.requestPermissions({ permissions: ['camera'] });
                return result.camera === 'granted';
            }

            // Permission denied
            return false;
        } catch (e) {
            log(`Permission check failed: ${e}`, 'error');
            // Fallback: try to use camera anyway
            return true;
        }
    }, []);

    // Start camera
    const startCamera = useCallback(async () => {
        if (!videoRef.current) return;

        const request = ++generation.current;
        dispatch({ type: 'SET_CAMERA_STATUS', payload: 'starting' });
        log(`Starting camera: ${cameraFacingMode}`);

        try {
            // Request permission first via Capacitor
            const hasPermission = await requestCameraPermission();
            if (request !== generation.current) return;
            if (!hasPermission) {
                dispatch({ type: 'SET_CAMERA_STATUS', payload: 'denied' });
                showToast('กรุณาอนุญาตการใช้กล้องในการตั้งค่า', 'error');
                return;
            }

            // Stop existing stream
            if (streamRef.current) {
                streamRef.current.getTracks().forEach((t) => t.stop());
            }

            const media=navigator.mediaDevices;
            const pref=preferencesRef.current[cameraFacingMode];
            const open=(id:string|null)=>media.getUserMedia({video:{
                ...(id?{deviceId:{exact:id}}:{facingMode:cameraFacingMode}),
                width:{ideal:1920},height:{ideal:1080}},audio:false});
            const retryable=(e:unknown)=>['NotFoundError','OverconstrainedError','NotReadableError','AbortError'].includes((e as Error).name);
            const enumerate=()=>media.enumerateDevices().catch(()=>[] as MediaDeviceInfo[]);
            let wanted=pref?.id??cameraDeviceId;
            let stream:MediaStream;
            if(wanted&&pref?.label){
                const available=await enumerate();
                if(request!==generation.current)return;
                const match=resolveRememberedCamera(available,pref,cameraFacingMode);
                if(match)wanted=match;
                else if(available.some(d=>d.kind==='videoinput'&&d.label))wanted=null;
            }
            try{stream=await open(wanted);}
            catch(error){
                if(!wanted||!retryable(error))throw error;
                if(request!==generation.current)return;
                const available=await enumerate();
                const recovered=pref?resolveRememberedCamera(available,pref,cameraFacingMode):null;
                if(request!==generation.current)return;
                if(recovered&&recovered!==wanted){
                    try{stream=await open(recovered);}
                    catch(retry){if(!retryable(retry))throw retry;if(request!==generation.current)return;stream=await open(null);}
                }else{stream=await open(null);}
                // Some WebViews only expose labels once permission and a stream are active.
                if(request!==generation.current){stream.getTracks().forEach(t=>t.stop());return;}
                if(pref?.label){
                    const visible=await enumerate();
                    if(request!==generation.current){stream.getTracks().forEach(t=>t.stop());return;}
                    const retryId=resolveRememberedCamera(visible,pref,cameraFacingMode);
                    if(retryId&&retryId!==stream.getVideoTracks()[0]?.getSettings().deviceId&&retryId!==wanted&&retryId!==recovered){
                        stream.getTracks().forEach(t=>t.stop());
                        try{stream=await open(retryId);}
                        catch(retry){if(!retryable(retry))throw retry;if(request!==generation.current)return;stream=await open(null);}
                    }
                }
            }

            if (request !== generation.current || !videoRef.current) { stream.getTracks().forEach(track => track.stop()); return; }
            streamRef.current = stream;
            videoRef.current.srcObject = stream;
            try {
                await videoRef.current.play();
            } catch (playErr) {
                // Ignore "interrupted by a new load request" error which is common when switching cameras or strict mode
                const msg = (playErr as Error).message || '';
                if (!msg.includes('interrupted by a new load request')) {
                    log(`Video play warning: ${msg}`, 'warn');
                }
            }

            if (request !== generation.current) return;
            const track = stream.getVideoTracks()[0];
            const actual = track.getSettings?.() ?? {};
            const facing = cameraFacing(actual.facingMode, track.label) ?? cameraFacingMode;
            const capabilities = track.getCapabilities?.() as { torch?: boolean } | undefined;
            const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
            if (request !== generation.current) return;
            const id = actual.deviceId || devices.find(d => d.kind === 'videoinput' && d.label && d.label === track.label)?.deviceId || cameraDeviceId || null;
            dispatch({ type: 'SET_CAMERA_READY', payload: {
                id, facing, devices: listCameraInputs(devices, id, facing), hasTorch: capabilities?.torch === true
            } });
            log('Camera ready');
        } catch (e) {
            if (request !== generation.current) return;
            const err = e as Error;
            log(`Camera error: ${err.message}`, 'error');

            if (err.name === 'NotAllowedError') {
                dispatch({ type: 'SET_CAMERA_STATUS', payload: 'denied' });
                showToast('กรุณาอนุญาตการใช้กล้อง', 'error');
            } else {
                void invalidateCapabilities();
                dispatch({ type: 'SET_CAMERA_STATUS', payload: 'error' });
                showToast('เปิดกล้องไม่สำเร็จ: ' + err.message, 'error');
            }
        }
    }, [cameraDeviceId, cameraFacingMode, dispatch, showToast, requestCameraPermission, videoRef]);

    // Stop camera
    const stopCamera = useCallback(() => {
        generation.current++;
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
        dispatch({ type: 'SET_CAMERA_STATUS', payload: 'off' });
        dispatch({ type: 'SET_TORCH_ON', payload: false });
        log('Camera stopped');
    }, [dispatch]);

    // Toggle camera on/off
    useEffect(() => {
        if (!controller) return;
        if (cameraOn) {
            startCamera();
        } else {
            stopCamera();
        }

        return () => {
            generation.current++;
            if (streamRef.current) {
                streamRef.current.getTracks().forEach((t) => t.stop());
            }
        };
    }, [cameraOn, startCamera, stopCamera, controller]);

    // Android can suspend a WebView's camera track while leaving its last frame on-screen.
    // Tear down that stale stream and reacquire it after the activity returns to foreground.
    useEffect(() => {
        if (!controller) return;
        const markSuspended = () => {
            if (!cameraOn) return;
            shouldRefreshOnResumeRef.current = true;
            stopCamera();
        };
        const refreshAfterResume = () => {
            if (!cameraOn || !shouldRefreshOnResumeRef.current) return;
            shouldRefreshOnResumeRef.current = false;
            if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
            resumeTimerRef.current = setTimeout(() => {
                startCamera();
            }, 250);
        };
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') markSuspended();
            else refreshAfterResume();
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('native-app-pause', markSuspended);
        window.addEventListener('native-app-resume', refreshAfterResume);
        window.addEventListener('pageshow', refreshAfterResume);

        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('native-app-pause', markSuspended);
            window.removeEventListener('native-app-resume', refreshAfterResume);
            window.removeEventListener('pageshow', refreshAfterResume);
            if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
        };
    }, [cameraOn, startCamera, stopCamera, controller]);

    // Switch facing mode
    const switchCamera = useCallback(() => {
        const newMode = facingMode === 'environment' ? 'user' : 'environment';
        const remembered=cameraLensPreferences[newMode];
        dispatch({ type: 'SET_CAMERA_SELECTION', payload: { id: remembered?.id??null, label:remembered?.label, facing: newMode } });
    }, [facingMode, cameraLensPreferences, dispatch]);

    const selectCamera = useCallback((id: string) => {
        const device = state.cameraDevices.find(d => d.id === id);
        if (!device || device.facing !== facingMode || (id === state.activeCameraId && id === cameraDeviceId)) return;
        dispatch({ type: 'SET_CAMERA_SELECTION', payload: { id, label:device.sourceLabel??'', facing: device.facing ?? facingMode } });
    }, [state.cameraDevices, state.activeCameraId, cameraDeviceId, facingMode, dispatch]);

    // Toggle torch
    const toggleTorch = useCallback(async () => {
        const stream = videoRef.current?.srcObject as MediaStream | null;
        if (!stream) return;
        const track = stream.getVideoTracks()[0];
        if (!track) return;

        const newTorchState = !torchOn;

        try {
            await track.applyConstraints({
                advanced: [{ torch: newTorchState } as MediaTrackConstraintSet],
            });
            dispatch({ type: 'SET_TORCH_ON', payload: newTorchState });
            log(`Torch ${newTorchState ? 'on' : 'off'}`);
        } catch (e) {
            log(`Torch toggle failed: ${e}`, 'error');
            showToast('ไม่สามารถเปิด/ปิดแฟลชได้', 'error');
        }
    }, [torchOn, dispatch, showToast, videoRef]);

    // Toggle camera on/off
    const toggleCameraOn = useCallback(() => {
        dispatch({ type: 'SET_CAMERA_ON', payload: !cameraOn });
    }, [cameraOn, dispatch]);

    return {
        videoRef,
        cameraOn,
        cameraStatus,
        facingMode,
        torchOn,
        hasMultipleCameras: state.hasMultipleCameras,
        hasTorch: state.hasTorch,
        toggleCameraOn,
        switchCamera,
        selectCamera,
        cameraDevices: state.cameraDevices,
        activeCameraId: state.activeCameraId,
        toggleTorch,
        startCamera,
        stopCamera,
    };
}
