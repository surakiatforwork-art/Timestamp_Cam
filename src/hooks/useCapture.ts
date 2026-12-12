import { useCallback, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { nativeCamera,nativeDimensions,nativeEnabled,takeNativeJpeg } from '../lib/nativeCamera';
import { Capacitor } from '@capacitor/core';
import { calculateCaptureCrop, captureFromVideo, processImportedImage, getLiveOutputGeometry } from '../lib/canvas';
import { generateId } from '../lib/format';
import { snapshotLiveLocation } from '../lib/liveLocation';
import { log } from '../lib/logger';
import { vibrateForCapture } from '../lib/deviceFeedback';
import type { PhotoRecord } from '../types';

export function useCapture() {
    const { state, dispatch, addPhoto, addNativePhoto, showToast } = useApp();
    const lastVfDimensions = useRef({ width: 0, height: 0 });
    const captureInFlightRef = useRef(false);
    const [isCapturing, setIsCapturing] = useState(false);

    // Update viewfinder dimensions (called from Stage)
    const updateViewfinderDimensions = useCallback((width: number, height: number) => {
        lastVfDimensions.current = { width, height };
    }, []);

    // Capture from camera
    const capturePhoto = useCallback(
        async (video: HTMLVideoElement) => {
            const native=nativeEnabled(state.settings);const dims=native?nativeDimensions(video):{width:video.videoWidth,height:video.videoHeight};
            if (captureInFlightRef.current || video.dataset.switching==='true' || !dims.width || !dims.height || (!native&&video.readyState < 2)) return;
            const captureStarted=performance.now();
            captureInFlightRef.current = true;
            setIsCapturing(true);
            vibrateForCapture();
            const capturedAt = new Date().toISOString();
            const capturedLocation=snapshotLiveLocation(state.settings);
            const sourceRect = video.closest('.viewfinder')?.getBoundingClientRect() ?? video.parentElement?.getBoundingClientRect() ?? video.getBoundingClientRect();
            window.dispatchEvent(new Event('timestamp-capture-start'));
            const { width: vfWidth, height: vfHeight } = lastVfDimensions.current;

            // Fallback to video dimensions if viewfinder not set
            const actualVfW = sourceRect.width || vfWidth || video.clientWidth;
            const actualVfH = sourceRect.height || vfHeight || video.clientHeight;

            const isFrontCamera = state.facingMode === 'user';
            let recoveryPath:string|undefined;

            try {
                const geometry=Capacitor.getPlatform()==='ios'?getLiveOutputGeometry(actualVfW,actualVfH,state.settings).source:{w:actualVfW,h:actualVfH};
                if(!(geometry.w>0&&geometry.h>0))throw Error('Camera frame not ready');
                const reference=calculateCaptureCrop(dims.width,dims.height,geometry.w,geometry.h,1);
                let nativePath:string|undefined;
                let width:number,height:number,baseBlob:Blob|undefined;
                if(native){
                    const captured=await takeNativeJpeg(geometry.w/geometry.h,isFrontCamera,state.settings.nativeCaptureMode==='instant');
                    if(captured.snapshotMs!==undefined)log('Instant preview snapshot: '+captured.snapshotMs+'ms');
                    if(captured.sensorOffsetMs!==undefined)log('Sensor frame offset: '+captured.sensorOffsetMs.toFixed(1)+'ms');
                    nativePath=captured.path;width=captured.width;height=captured.height;
                    if(Capacitor.getPlatform()==='ios')recoveryPath=nativePath;
                }else{
                    const captured=captureFromVideo(video,geometry.w,geometry.h,isFrontCamera,Number(video.dataset.captureZoom??1));
                    width=captured.width;height=captured.height;baseBlob=await captured.blob;
                }
                window.dispatchEvent(new Event("timestamp-capture-saving"));
                const encodeFinished=performance.now();
                const now = capturedAt;

                const record: Omit<PhotoRecord,"baseBlob"> = {
                    id: generateId(),
                    width,
                    height,
                    sourceJpegQuality: .92,
                    overlayReferenceWidth: reference.outW,
                    overlayReferenceHeight: reference.outH,
                    createdAtISO: now,
                    timeMode: 'now',
                    timeValueISO: now,
                    ...capturedLocation,
                    sourceName: 'camera',
                    fromFrontMirror: isFrontCamera,
                    remark: state.settings.defaultRemark,
                };

                if(nativePath){
                    if(Capacitor.getPlatform()==='ios'){
                        await addNativePhoto(record,nativePath);
                        recoveryPath=undefined;
                        void nativeCamera.release({path:nativePath}).catch(()=>{});
                    }else{
                        try{await addNativePhoto(record,nativePath);}
                        finally{void nativeCamera.release({path:nativePath}).catch(()=>{});}
                    }
                }else if(baseBlob)await addPhoto({...record,baseBlob});
                else throw Error('No captured image');
                log(`Capture timing: encode ${Math.round(encodeFinished-captureStarted)}ms, save ${Math.round(performance.now()-encodeFinished)}ms, total ${Math.round(performance.now()-captureStarted)}ms`);
                window.dispatchEvent(new CustomEvent('timestamp-capture-saved', { detail: { id: record.id, rect: sourceRect } }));
            } catch (e) {
                window.dispatchEvent(new Event("timestamp-capture-failed"));
                log(`Capture failed: ${e}`, 'error');
                showToast(recoveryPath?'บันทึกเข้าคลังไม่สำเร็จ แต่เก็บไฟล์ภาพไว้ในแอป Files > Timestamp Recovery แล้ว':'ถ่ายหรือบันทึกภาพไม่สำเร็จ กรุณาตรวจสอบพื้นที่ว่างในเครื่อง', 'error');
            } finally {
                captureInFlightRef.current = false;
                setIsCapturing(false);
            }
        },
        [state.facingMode, state.settings, addPhoto, addNativePhoto, showToast]
    );

    // Import from files
    const importPhotos = useCallback(
        async (files: FileList | File[], _ordered = false) => {
            const fileArray = Array.from(files);
            const capturedAt=new Date().toISOString();
            const capturedLocation=snapshotLiveLocation(state.settings);
            log(`Importing ${fileArray.length} files`);

            let successCount = 0;
            let completedCount = 0;
            dispatch({ type: 'SET_IMPORT_PROGRESS', payload: { current: 0, total: fileArray.length } });

            const processFile = async (file: File) => {
                if (!file.type.startsWith('image/')) {
                    log(`Skipping non-image: ${file.name}`, 'warn');
                    completedCount++;
                    dispatch({ type: 'SET_IMPORT_PROGRESS', payload: { current: completedCount, total: fileArray.length } });
                    return;
                }

                try {
                    const { blob, width, height } = await processImportedImage(file);
                    const now = capturedAt;

                    const record: PhotoRecord = {
                        id: generateId(),
                        baseBlob: blob,
                        width,
                        height,
                        createdAtISO: now,
                        timeMode: 'now',
                        timeValueISO: now,
                        ...capturedLocation,
                        sourceJpegQuality: .92,
                        sourceName: file.name,
                        fromFrontMirror: false,
                        remark: state.settings.defaultRemark,
                    };

                    await addPhoto(record);
                    successCount++;
                } catch (e) {
                    log(`Import failed for ${file.name}: ${e}`, 'error');
                } finally {
                    completedCount++;
                    dispatch({ type: 'SET_IMPORT_PROGRESS', payload: { current: completedCount, total: fileArray.length } });
                }
            };

            let nextIndex = 0;
            const worker = async () => {
                while (nextIndex < fileArray.length) {
                    const file = fileArray[nextIndex++];
                    await processFile(file);
                }
            };
            await Promise.all(Array.from({ length: Math.min(1, fileArray.length) }, worker));
            dispatch({ type: 'SET_IMPORT_PROGRESS', payload: null });

            if (successCount > 0) {
                showToast(successCount===fileArray.length?`นำเข้า ${successCount} รูปแล้ว`:`นำเข้า ${successCount}/${fileArray.length} รูป · บางรูปไม่สำเร็จ`,successCount===fileArray.length?'success':'info');
            } else {
                showToast('นำเข้ารูปไม่สำเร็จ', 'error');
            }
        },
        [state.settings, dispatch, addPhoto, showToast]
    );

    return {
        capturePhoto,
        importPhotos,
        updateViewfinderDimensions,
        isCapturing,
    };
}
