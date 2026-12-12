import { warmCaptureEncoder } from '../lib/captureEncoder';
import { nativeCamera,nativeEnabled,nativeInputs } from '../lib/nativeCamera';
import { useRef, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import { log } from '../lib/logger';
import { Camera } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { cameraFacing, listCameraInputs, resolveRememberedCamera } from '../lib/cameraInputs';
import { invalidateCapabilities, refreshCapabilities, currentCameraInventory, enrichCameraInputs, widestInput } from '../lib/cameraCapabilities';

function cameraDeadline<T>(work:Promise<T>,ms:number):Promise<T>{
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('Camera response timed out')),ms);
        work.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
    });
}
let switchingSelection=false;
async function prepareTransition(video:HTMLVideoElement|null,native:boolean){
    if(!video)return;
    video.dataset.switching='true';
    let dataUrl:string|undefined;
    if(native){
        // On iOS a switch must not allocate another full-resolution camera image.
        if(Capacitor.getPlatform()!=='ios'){try{dataUrl=(await cameraDeadline(nativeCamera.snapshot(),450)).dataUrl;}catch{}}
    }else if(video.videoWidth&&video.videoHeight){
        try{
            const canvas=document.createElement('canvas'),scale=Math.min(1,480/Math.max(video.videoWidth,video.videoHeight));
            canvas.width=Math.max(1,Math.round(video.videoWidth*scale));canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
            canvas.getContext('2d')?.drawImage(video,0,0,canvas.width,canvas.height);
            dataUrl=canvas.toDataURL('image/jpeg',.72);
        }catch{}
    }
    window.dispatchEvent(new CustomEvent('timestamp-camera-transition',{detail:{dataUrl,native,zoom:Number(video.dataset.captureZoom)||1}}));
}
export function useCamera(controller = false) {
    const { state, dispatch, showToast, videoRef } = useApp();
    const generation = useRef(0);
    const streamRef = useRef<MediaStream | null>(null);
    const deviceCache=useRef<MediaDeviceInfo[]>([]);
    const shouldRefreshOnResumeRef = useRef(false);
    const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const { cameraOn, facingMode, torchOn, cameraStatus } = state;
    const { cameraDeviceId, cameraFacingMode, cameraLensPreferences,nativeLensPreferences } = state.settings;
    const native=nativeEnabled(state.settings);
    const gesture=native&&state.settings.gestureRecognitionEnabled===true;
    const nativeSelected=nativeLensPreferences[cameraFacingMode]?.id;
    const nativePreferenceRef=useRef(nativeLensPreferences);nativePreferenceRef.current=nativeLensPreferences;
    const nativeWasActive=useRef(false);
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
    const startCamera = useCallback(async (overrideId?: string,initialZoom=1): Promise<string|null|undefined> => {
        if (!videoRef.current) return;

        const request = ++generation.current;
        dispatch({ type: 'SET_CAMERA_STATUS', payload: 'starting' });
        log(`Starting camera: ${cameraFacingMode}`);

        try {
            // Request permission first via Capacitor
            const hasPermission = overrideId && streamRef.current?.getVideoTracks().some(t=>t.readyState==='live') ? true : await requestCameraPermission();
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

            if(native){
                if(streamRef.current){streamRef.current.getTracks().forEach(t=>t.stop());streamRef.current=null;}
                videoRef.current.srcObject=null;
                await cameraDeadline(refreshCapabilities(),5000);
                if(request!==generation.current)return;
                const available=await cameraDeadline(nativeCamera.list(),5000);
                if(request!==generation.current)return;
                const inputs=nativeInputs(available.ids);
                const target=inputs.find(i=>i.id===(overrideId??nativePreferenceRef.current[cameraFacingMode]?.id)&&i.facing===cameraFacingMode)
                    ??widestInput(inputs,cameraFacingMode)??inputs.find(i=>i.facing===cameraFacingMode);
                if(!target?.nativeId||!target.facing)throw Error('Native camera unavailable');
                nativeWasActive.current=true;
                const result=await cameraDeadline(nativeCamera.start({id:target.nativeId,zoom:initialZoom,gesture}),8000);
                if(request!==generation.current||!videoRef.current)return;
                videoRef.current.dataset.nativeWidth=String(result.width);videoRef.current.dataset.nativeHeight=String(result.height);
                videoRef.current.dataset.zoomMax=String(result.zoomMax??3);
                videoRef.current.dataset.gestureAvailable=String(!!result.gestureAvailable);
                videoRef.current.dataset.exposureMin=String(result.exposureMin??0);
                videoRef.current.dataset.exposureMax=String(result.exposureMax??0);
                videoRef.current.dataset.exposureStep=String(result.exposureStep??0);
                videoRef.current.dataset.exposureIndex=String(result.exposureIndex??0);
                dispatch({type:'SET_CAMERA_READY',payload:{id:target.id,facing:target.facing,devices:inputs,hasTorch:result.hasTorch,remember:false}});
                warmCaptureEncoder();log('CameraX ready: '+target.nativeId);
                return target.id;
            }
            if(nativeWasActive.current){await nativeCamera.stop();nativeWasActive.current=false;}
            delete videoRef.current.dataset.nativeWidth;delete videoRef.current.dataset.nativeHeight;
            delete videoRef.current.dataset.zoomMax;
            delete videoRef.current.dataset.exposureMin;delete videoRef.current.dataset.exposureMax;delete videoRef.current.dataset.exposureStep;delete videoRef.current.dataset.exposureIndex;
            const media=navigator.mediaDevices;
            const pref=preferencesRef.current[cameraFacingMode];
            const open=(id:string|null)=>media.getUserMedia({video:{
                ...(id?{deviceId:{exact:id}}:{facingMode:cameraFacingMode}),
                width:{ideal:1920},height:{ideal:1080}},audio:false});
            const retryable=(e:unknown)=>['NotFoundError','OverconstrainedError','NotReadableError','AbortError'].includes((e as Error).name);
            const enumerate=()=>media.enumerateDevices().catch(()=>[] as MediaDeviceInfo[]);
            let wanted=overrideId??pref?.id??cameraDeviceId;
            let stream:MediaStream;
            if(!overrideId&&wanted&&pref?.label){
                const available=await enumerate();
                if(request!==generation.current)return;
                const match=resolveRememberedCamera(available,pref,cameraFacingMode);
                if(match)wanted=match;
                else if(available.some(d=>d.kind==='videoinput'&&d.label))wanted=null;
            }
            // Manual/automatic switches within a permission-granted stream can reuse its
            // verified device list. Avoid a native scan + enumeration on the critical path.
            if(!overrideId){
                await refreshCapabilities();
                if(request!==generation.current)return;
                if(!wanted){
                    const known=await enumerate();
                    if(request!==generation.current)return;
                    const initialInputs=enrichCameraInputs(listCameraInputs(known,null,cameraFacingMode),currentCameraInventory());
                    wanted=widestInput(initialInputs,cameraFacingMode)?.id??null;
                }
            }
            try{stream=await open(wanted);}
            catch(error){
                if(!wanted||!retryable(error))throw error;
                if(request!==generation.current)return;
                const available=await enumerate();
                const recovered=!overrideId&&pref?resolveRememberedCamera(available,pref,cameraFacingMode):null;
                if(request!==generation.current)return;
                if(recovered&&recovered!==wanted){
                    try{stream=await open(recovered);}
                    catch(retry){if(!retryable(retry))throw retry;if(request!==generation.current)return;stream=await open(null);}
                }else{stream=await open(null);}
                // Some WebViews only expose labels once permission and a stream are active.
                if(request!==generation.current){stream.getTracks().forEach(t=>t.stop());return;}
                if(!overrideId&&pref?.label){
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

            if(!overrideId){
                const visible=await enumerate();
                if(request!==generation.current){stream.getTracks().forEach(t=>t.stop());return;}
                const current=stream.getVideoTracks()[0]?.getSettings().deviceId;
                const remembered=pref?resolveRememberedCamera(visible,pref,cameraFacingMode):null;
                const widest=widestInput(enrichCameraInputs(listCameraInputs(visible,current??null,cameraFacingMode),currentCameraInventory()),cameraFacingMode);
                const target=remembered??(!pref||pref.label?widest?.id:null);
                if(target && target!==current){
                    stream.getTracks().forEach(t=>t.stop());
                    try{stream=await open(target);}
                    catch(e){if(!retryable(e))throw e;if(request!==generation.current)return;stream=await open(null);}
                }
                deviceCache.current=visible;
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
            const cached=deviceCache.current;
            const cachedMatch=cached.find(d=>d.kind==='videoinput'&&d.deviceId===actual.deviceId&&d.label===track.label);
            const devices = cachedMatch ? cached : await enumerate();
            deviceCache.current=devices;
            if (request !== generation.current) return;
            const id = actual.deviceId || devices.find(d => d.kind === 'videoinput' && d.label && d.label === track.label)?.deviceId || cameraDeviceId || null;
            dispatch({ type: 'SET_CAMERA_READY', payload: {
                id, facing, devices: enrichCameraInputs(listCameraInputs(devices, id, facing),currentCameraInventory()), hasTorch: capabilities?.torch === true, remember: !overrideId
            } });
            warmCaptureEncoder();
            log('Camera ready');
            return id;
        } catch (e) {
            if (request !== generation.current) return;
            const err = e as Error;
            if(native){
                await cameraDeadline(nativeCamera.stop(),2000).catch(()=>{});
                if(request!==generation.current)return;
                nativeWasActive.current=false;
                log('Native fallback: '+err.message,'warn');
                dispatch({type:'SET_SETTINGS',payload:{cameraEngine:'webview'}});
                showToast('เปลี่ยนเป็น WebView อัตโนมัติ','info');
                return;
            }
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
    }, [cameraDeviceId, cameraFacingMode, native, nativeSelected, gesture, dispatch, showToast, requestCameraPermission, videoRef]);

    // Stop camera
    const stopCamera = useCallback(() => {
        generation.current++;
        if(nativeWasActive.current){void nativeCamera.stop().catch(()=>{});nativeWasActive.current=false;}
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
            if(nativeWasActive.current){void nativeCamera.stop().catch(()=>{});nativeWasActive.current=false;}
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
            if(resumeTimerRef.current){clearTimeout(resumeTimerRef.current);resumeTimerRef.current=null;}
            stopCamera();
        };
        const refreshAfterResume = () => {
            if (!cameraOn || !shouldRefreshOnResumeRef.current) return;
            shouldRefreshOnResumeRef.current = false;
            if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
            resumeTimerRef.current = setTimeout(() => {
                resumeTimerRef.current=null;
                if(document.hidden){shouldRefreshOnResumeRef.current=true;return;}
                startCamera();
            }, 250);
        };
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') markSuspended();
            else refreshAfterResume();
        };

        const deviceChanged=()=>{deviceCache.current=[];};
        navigator.mediaDevices?.addEventListener('devicechange',deviceChanged);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('native-app-pause', markSuspended);
        window.addEventListener('native-app-resume', refreshAfterResume);
        window.addEventListener('pageshow', refreshAfterResume);

        return () => {
            navigator.mediaDevices?.removeEventListener('devicechange',deviceChanged);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('native-app-pause', markSuspended);
            window.removeEventListener('native-app-resume', refreshAfterResume);
            window.removeEventListener('pageshow', refreshAfterResume);
            if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
        };
    }, [cameraOn, startCamera, stopCamera, controller]);

    useEffect(()=>{
        if(!controller||!native)return;
        let disposed=false;
        const handle=nativeCamera.addListener('cameraError',e=>{
            if(disposed||document.hidden||!cameraOn||!nativeWasActive.current)return;
            log('Native camera error: '+e.message,'warn');
            generation.current++;
            dispatch({type:'SET_SETTINGS',payload:{cameraEngine:'webview'}});
            showToast('เปลี่ยนเป็น WebView อัตโนมัติ','info');
        });
        return()=>{disposed=true;void handle.then(h=>h.remove()).catch(()=>{});};
    },[controller,native,dispatch,cameraOn,showToast]);

    // Switch facing mode
    const switchCamera = useCallback(async () => {
        if(switchingSelection||cameraStatus!=='ready'||videoRef.current?.dataset.switching==='true')return;
        switchingSelection=true;
        try{await prepareTransition(videoRef.current,native);
        const newMode = facingMode === 'environment' ? 'user' : 'environment';
        const remembered=(native?nativeLensPreferences:cameraLensPreferences)[newMode];
        dispatch({ type: 'SET_CAMERA_SELECTION', payload: { id: remembered?.id??null, label:remembered?.label, facing: newMode } });
        }finally{switchingSelection=false;}
    }, [facingMode, cameraLensPreferences,nativeLensPreferences,native, dispatch,cameraStatus,videoRef]);

    const selectCamera = useCallback(async (id: string) => {
        const device = state.cameraDevices.find(d => d.id === id);
        if (!device || device.facing !== facingMode || id===state.activeCameraId || switchingSelection || cameraStatus!=='ready' || videoRef.current?.dataset.switching==='true') return;
        switchingSelection=true;
        try{await prepareTransition(videoRef.current,native);
        dispatch({ type: 'SET_CAMERA_SELECTION', payload: { id, label:device.sourceLabel??'', facing: device.facing ?? facingMode } });
        }finally{switchingSelection=false;}
    }, [state.cameraDevices, state.activeCameraId, facingMode, dispatch,cameraStatus,videoRef,native]);

    // Toggle torch
    const toggleTorch = useCallback(async () => {
        if(native){
            try{await nativeCamera.setTorch({on:!torchOn});dispatch({type:'SET_TORCH_ON',payload:!torchOn});}
            catch(e){log('Native torch failed: '+e,'error');}
            return;
        }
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
    }, [torchOn, native, dispatch, showToast, videoRef]);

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
