import { Capacitor } from '@capacitor/core';
import { Sun, Hand } from 'lucide-react';
import { useConfirmOpen } from '../common/ConfirmDialog';
import { useEffect, useRef, useLayoutEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useApp } from '../../context/AppContext';
import { normalizeGestureCountdown,normalizeGestureHold } from '../../lib/settings';
import { useCamera } from '../../hooks/useCamera';
import { calculateCoverCrop,getLiveOutputGeometry } from '../../lib/canvas';
import {nativeCamera,nativeEnabled,type GestureStatus,type HandBounds} from '../../lib/nativeCamera';
import LiveOverlay from './LiveOverlay';
import GestureRing from './GestureRing';
import CameraLensPicker from './CameraLensPicker';

export default function Stage() {
    const { state } = useApp();
    const { videoRef, cameraStatus, facingMode, cameraOn, cameraDevices, activeCameraId, selectCamera } = useCamera(true);
    const viewfinderRef = useRef<HTMLDivElement>(null);
    const flashRef = useRef<HTMLDivElement>(null);
    const [transition,setTransition]=useState<{dataUrl?:string;native:boolean;zoom:number;mirror:boolean}|null>(null);
    const transitionRef=useRef<HTMLDivElement>(null);
    const transitionStarted=useRef(false);
    const captureProgressRef=useRef<HTMLDivElement>(null);
    const flashAnimation = useRef<Animation | null>(null);
    const flyAnimation = useRef<Animation | null>(null);
    const flyNode = useRef<HTMLImageElement | null>(null);
    const flyFade = useRef<Animation | null>(null);
    const cardArrival = useRef<Animation | null>(null);
    const flyFrame = useRef(0);
    const focusTimer = useRef<ReturnType<typeof setTimeout>>();
    const focusGeneration = useRef(0);
    const [focus, setFocus] = useState<{ x: number; y: number } | null>(null);
    const [focusSupported, setFocusSupported] = useState(false);
    const focusBusy = useRef(false);
    const [exposure,setExposure]=useState({min:0,max:0,step:0,index:0});
    const exposureRef=useRef(exposure), exposureEpoch=useRef(0), exposurePending=useRef(false);
    const exposureWanted=useRef<number|null>(null), exposureApplied=useRef(0);
    const exposureDrag=useRef(false),focusAnchor=useRef<{x:number;y:number}|null>(null);
    const [exposureDragging,setExposureDragging]=useState(false);
    const exposureAvailable=exposure.max>exposure.min&&exposure.step>0;
    const hideFocusLater=()=>{clearTimeout(focusTimer.current);focusTimer.current=setTimeout(()=>{if(!exposureDrag.current&&!points.current.size)setFocus(null);},2300);};
    const pumpExposure=async()=>{
        if(exposurePending.current||exposureWanted.current===null)return;
        const token=exposureEpoch.current,index=exposureWanted.current;
        exposureWanted.current=null;exposurePending.current=true;
        try{
            const result=await nativeCamera.setExposure({index});
            if(token===exposureEpoch.current){
                exposureApplied.current=result.index;
                if(exposureWanted.current===null){exposureRef.current={...exposureRef.current,index:result.index};setExposure(exposureRef.current);}
            }
        }catch{
            if(token===exposureEpoch.current&&exposureWanted.current===null){
                exposureRef.current={...exposureRef.current,index:exposureApplied.current};setExposure(exposureRef.current);
            }
        }finally{exposurePending.current=false;if(exposureWanted.current!==null)void pumpExposure();}
    };
    const updateExposure=(value:number)=>{
        const e=exposureRef.current,index=Math.max(e.min,Math.min(e.max,Math.round(value)));
        if(index===e.index)return;
        exposureRef.current={...e,index};setExposure(exposureRef.current);
        exposureWanted.current=index;void pumpExposure();
    };
    const [zoom, setZoom] = useState(1);
    const zoomRef = useRef(1);
    const zoomFrame=useRef(0);
    const points = useRef(new Map<number, { x: number; y: number }>());
    const gesture = useRef<{ distance: number; zoom: number; pinched: boolean; x: number; y: number; time: number; exposureStart:number; exposing?:boolean; moved?:boolean; slider?:boolean } | null>(null);
    const { settings } = state;
    const native=nativeEnabled(settings);
    const showVideo = cameraOn && cameraStatus === 'ready';
    const previewOpen=state.activeModal==='preview';
    useEffect(()=>{
        const begin=(event:Event)=>{
            const detail=(event as CustomEvent<{dataUrl?:string;native:boolean;zoom:number}>).detail;
            transitionStarted.current=false;
            setTransition({...detail,mirror:!detail.native&&facingMode==='user'});
        };
        window.addEventListener('timestamp-camera-transition',begin);
        return()=>window.removeEventListener('timestamp-camera-transition',begin);
    },[facingMode]);
    useEffect(()=>{
        if(!transition)return;
        if(!cameraOn||cameraStatus==='error'||cameraStatus==='denied'||state.activeModal!=='none'){setTransition(null);return;}
        if(cameraStatus==='starting'){transitionStarted.current=true;return;}
        if(cameraStatus!=='ready'||!transitionStarted.current)return;
        let frame=0,videoFrame:number|undefined,timer:ReturnType<typeof setTimeout>|undefined;
        let anim:Animation|undefined,disposed=false;
        const video=videoRef.current;
        const finish=()=>{
            if(disposed||anim)return;
            clearTimeout(timer);
            frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(()=>{
                if(disposed)return;
                const el=transitionRef.current;
                if(!el||window.matchMedia('(prefers-reduced-motion: reduce)').matches){setTransition(null);return;}
                anim=el.animate([{opacity:1},{opacity:0}],{duration:220,easing:'ease-out',fill:'forwards'});
                void anim.finished.then(()=>{if(!disposed)setTransition(null);}).catch(()=>{});
            });});
        };
        // WebView waits for the new video frame; CameraX already gates readiness on STREAMING.
        if(!native&&video?.requestVideoFrameCallback){videoFrame=video.requestVideoFrameCallback(finish);timer=setTimeout(finish,300);}
        else finish();
        return()=>{disposed=true;clearTimeout(timer);cancelAnimationFrame(frame);anim?.cancel();if(videoFrame!==undefined)video?.cancelVideoFrameCallback?.(videoFrame);};
    },[transition,cameraStatus,cameraOn,state.activeModal,native,videoRef]);
    const nativeLayoutActive=native&&showVideo&&state.activeModal==='none'&&!state.importProgress&&!state.downloadProgress;
    const confirmOpen=useConfirmOpen();
    const [handStatus,setHandStatus]=useState<GestureStatus|null>(null);
    const [handFrameTimeout,setHandFrameTimeout]=useState(false);
    const [gestureCaptureBusy,setGestureCaptureBusy]=useState(false);
    const [gestureMenu,setGestureMenu]=useState(false);
    const [handCountdown,setHandCountdown]=useState<{id:number;ms:number;bounds:HandBounds;handId?:number;gesture:string;startedAt:number}|null>(null);
    const countdownRef=useRef<{id:number;ms:number;bounds:HandBounds;handId?:number;gesture:string;startedAt:number}|null>(null);
    const countdownTimer=useRef<ReturnType<typeof setTimeout>>();
    const countdownSequence=useRef(0);
    const gestureShotPending=useRef(false);
    const captureInProgress=useRef(false);
    const lastHandFrame=useRef(0);
    const [handGeometry,setHandGeometry]=useState({x:0,y:0,w:0,h:0});
    const cancelCountdown=(finish=true)=>{
        const pending=countdownRef.current;
        clearTimeout(countdownTimer.current);countdownRef.current=null;setHandCountdown(null);
        if(pending&&finish)void nativeCamera.finishGestureCycle().catch(()=>{});
    };
    useEffect(()=>{
        const begin=()=>{captureInProgress.current=true;cancelCountdown();setGestureCaptureBusy(true);};
        const end=()=>{
            captureInProgress.current=false;setGestureCaptureBusy(false);
            if(gestureShotPending.current){gestureShotPending.current=false;void nativeCamera.finishGestureCycle().catch(()=>{});}
        };
        const menu=()=>setGestureMenu(!!document.querySelector('.camera-lens-dropdown,.topbar-more-panel'));
        const observer=new MutationObserver(menu);
        observer.observe(document.body,{childList:true,subtree:true});
        window.addEventListener('timestamp-capture-start',begin);window.addEventListener('timestamp-capture-saved',end);window.addEventListener('timestamp-capture-failed',end);
        return()=>{observer.disconnect();clearTimeout(countdownTimer.current);window.removeEventListener('timestamp-capture-start',begin);window.removeEventListener('timestamp-capture-saved',end);window.removeEventListener('timestamp-capture-failed',end);};
    },[]);
    const handActive=nativeLayoutActive&&settings.gestureRecognitionEnabled&&!confirmOpen&&!gestureCaptureBusy&&!transition&&!gestureMenu;
    const handActiveRef=useRef(handActive);handActiveRef.current=handActive;
    const confidenceRef=useRef(settings.gestureConfidencePercent);confidenceRef.current=settings.gestureConfidencePercent;
    const delayRef=useRef(settings.gestureCountdownSeconds);delayRef.current=settings.gestureCountdownSeconds;
    const fireGestureShutter=(id:number)=>{
        if(countdownRef.current?.id!==id)return;
        if(!handActiveRef.current||document.hidden||document.querySelector('.camera-lens-dropdown,.topbar-more-panel,.confirm-backdrop')){cancelCountdown();return;}
        cancelCountdown(false);
        gestureShotPending.current=true;
        window.dispatchEvent(new Event('timestamp-gesture-shutter'));
        // capture-start is synchronous in the shared capture path. If the
        // shutter guard rejected the request, explicitly finish the cycle.
        if(!captureInProgress.current&&gestureShotPending.current){
            gestureShotPending.current=false;void nativeCamera.finishGestureCycle().catch(()=>{});
        }
    };
    useEffect(()=>{
        setHandStatus(null);setHandFrameTimeout(false);cancelCountdown();
        if(!native||!settings.gestureRecognitionEnabled||!showVideo)return;
        if(videoRef.current?.dataset.gestureAvailable!=='true'){
            setHandStatus({state:'error',gesture:'None',score:0,elapsedMs:0});return;
        }
        let disposed=false;
        const subscription=nativeCamera.addListener('gestureStatus',status=>{
            if(disposed||!handActiveRef.current||document.hidden||captureInProgress.current)return;
            lastHandFrame.current=performance.now();setHandFrameTimeout(false);setHandStatus(status);
            if(status.state==='error'){cancelCountdown();return;}
            if(countdownRef.current){
                if(status.bounds&&status.handId===countdownRef.current.handId)countdownRef.current.bounds=status.bounds;
                return;
            }
            if(status.state!=='confirmed'||!status.bounds||status.score+1e-6<confidenceRef.current/100)return;
            const next={id:++countdownSequence.current,ms:Math.round(normalizeGestureCountdown(delayRef.current)*1000),bounds:status.bounds,handId:status.handId,gesture:status.gesture,startedAt:performance.now()};
            countdownRef.current=next;setHandCountdown(next);
            // The rendered arc completes the second ring before firing.
            // A bounded fallback covers browsers that suppress animation events.
            countdownTimer.current=setTimeout(()=>{if(!disposed)fireGestureShutter(next.id);},next.ms+400);
        });
        return()=>{disposed=true;clearTimeout(countdownTimer.current);countdownRef.current=null;void subscription.then(h=>h.remove()).catch(()=>{});};
    },[native,settings.gestureRecognitionEnabled,showVideo,activeCameraId,videoRef]);
    useEffect(()=>{
        if(!handActive){cancelCountdown();setHandStatus(null);}
        if(!native||!settings.gestureRecognitionEnabled||!showVideo||videoRef.current?.dataset.gestureAvailable!=='true')return;
        let disposed=false;
        const update=()=>{
            lastHandFrame.current=performance.now();setHandFrameTimeout(false);
            const active=handActive&&!document.hidden;
            if(!active){cancelCountdown();setHandStatus(null);}
            void nativeCamera.setGestureActive({active,confidencePercent:settings.gestureConfidencePercent,holdMs:normalizeGestureHold(settings.gestureHoldMs)}).then(result=>{
                if(!disposed&&active&&result?.active===false)setHandStatus({state:'error',gesture:'None',score:0,elapsedMs:0});
            }).catch(()=>{if(!disposed&&active)setHandStatus({state:'error',gesture:'None',score:0,elapsedMs:0});});
        };
        const watchdog=setInterval(()=>{if(handActive&&!document.hidden&&performance.now()-lastHandFrame.current>6000){setHandFrameTimeout(true);cancelCountdown();}},1000);
        update();document.addEventListener('visibilitychange',update);
        return()=>{disposed=true;clearInterval(watchdog);document.removeEventListener('visibilitychange',update);void nativeCamera.setGestureActive({active:false}).catch(()=>{});};
    },[native,settings.gestureRecognitionEnabled,settings.gestureConfidencePercent,settings.gestureHoldMs,showVideo,handActive,activeCameraId,videoRef]);
    useLayoutEffect(()=>{
        const frame=viewfinderRef.current;if(!frame)return;
        const update=()=>setHandGeometry(getLiveOutputGeometry(frame.clientWidth,frame.clientHeight,settings).source);
        update();const observer=new ResizeObserver(update);observer.observe(frame);
        return()=>observer.disconnect();
    },[settings.outputMode,settings.presetSize,settings.fitMode]);
    const bounds=handCountdown?.bounds??handStatus?.bounds;
    const handCircle=handActive&&bounds&&handGeometry.w>0&&handGeometry.h>0&&bounds.width>0&&bounds.height>0?(()=>{
        const scale=Math.max(handGeometry.w/bounds.width,handGeometry.h/bounds.height);
        const imageW=bounds.width*scale,imageH=bounds.height*scale;
        const cx=(bounds.left+bounds.right)/2,cy=(bounds.top+bounds.bottom)/2;
        const x=handGeometry.x+(handGeometry.w-imageW)/2+(facingMode==='user'?1-cx:cx)*imageW;
        const y=handGeometry.y+(handGeometry.h-imageH)/2+cy*imageH;
        const diameter=Math.max(38,Math.hypot((bounds.right-bounds.left)*imageW,(bounds.bottom-bounds.top)*imageH)*1.12);
        return {x,y,diameter};
    })():null;
    useEffect(()=>{
        const video=videoRef.current;
        if(native||!video||!showVideo)return;
        if(previewOpen)video.pause();
        else if(video.paused)void video.play().catch(()=>{});
    },[previewOpen,showVideo,videoRef,native]);
    useLayoutEffect(()=>{
        if(!native)return;
        const frame=viewfinderRef.current;if(!frame)return;
        let raf=0;
        const layout=()=>{raf=0;const r=frame.getBoundingClientRect();const g=getLiveOutputGeometry(r.width,r.height,settings).source;const d=window.devicePixelRatio||1;
            if(Capacitor.getPlatform()==='ios'){
                void nativeCamera.layout({x:r.left+g.x,y:r.top+g.y,width:g.w,height:g.h,visible:nativeLayoutActive,coordinateSpace:'css'}).catch(()=>{});
            }else void nativeCamera.layout({x:Math.round((r.left+g.x)*d),y:Math.round((r.top+g.y)*d),width:Math.round(g.w*d),height:Math.round(g.h*d),visible:nativeLayoutActive}).catch(()=>{});};
        const schedule=()=>{if(!raf)raf=requestAnimationFrame(layout);};
        document.documentElement.classList.toggle('native-camera-visible',nativeLayoutActive);
        layout();const resize=new ResizeObserver(schedule);resize.observe(frame);window.addEventListener('resize',schedule);
        return()=>{document.documentElement.classList.remove('native-camera-visible');resize.disconnect();window.removeEventListener('resize',schedule);cancelAnimationFrame(raf);};
    },[native,nativeLayoutActive,settings,activeCameraId]);
    // Digital zoom is relative to the selected lens. Only the lens picker or
    // facing switch may change the active camera ID.
    const maxZoom=native&&showVideo?Math.max(1,Math.min(3,Number(videoRef.current?.dataset.zoomMax)||3)):3;
    const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const applyCrop = (value:number) => {
        const crop=Math.max(1,Math.min(maxZoom,value));
        if(native&&showVideo)void nativeCamera.setZoom({zoom:crop}).catch(()=>{});
        if(videoRef.current){
            videoRef.current.dataset.captureZoom=String(crop);
            videoRef.current.style.setProperty('--camera-zoom',String(crop));
        }
    };
    const setCameraZoom = (value: number) => {
        const next = Math.max(1, Math.min(maxZoom, value));
        zoomRef.current = next;
        if(!native)applyCrop(next);
        if(!zoomFrame.current)zoomFrame.current=requestAnimationFrame(()=>{zoomFrame.current=0;if(native)applyCrop(zoomRef.current);setZoom(zoomRef.current);});
    };
    useEffect(()=>()=>cancelAnimationFrame(zoomFrame.current),[]);
    const manualSelect=(id:string)=>{
        void selectCamera(id);
    };
    const cycleZoom=()=>{
        const current=zoomRef.current;
        const levels=[1,2,3].filter(n=>n<=maxZoom);
        if(maxZoom>levels[levels.length-1]+.01)levels.push(maxZoom);
        setCameraZoom(levels.find(n=>n>current+.01)??1);
    };
    useLayoutEffect(() => {
        cancelAnimationFrame(zoomFrame.current);zoomFrame.current=0;
        points.current.clear();gesture.current=null;
        zoomRef.current=1;setZoom(1);applyCrop(1);
        setFocus(null);focusAnchor.current=null;focusGeneration.current++;focusBusy.current=false;
        exposureEpoch.current++;exposureWanted.current=null;exposureDrag.current=false;setExposureDragging(false);
        const data=videoRef.current?.dataset;
        const nextExposure=showVideo&&native?{min:Number(data?.exposureMin)||0,max:Number(data?.exposureMax)||0,step:Number(data?.exposureStep)||0,index:Number(data?.exposureIndex)||0}:{min:0,max:0,step:0,index:0};
        exposureRef.current=nextExposure;exposureApplied.current=nextExposure.index;setExposure(nextExposure);
        clearTimeout(focusTimer.current);
        const track = (videoRef.current?.srcObject as MediaStream | null)?.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() as (MediaTrackCapabilities & { focusMode?: string[]; pointsOfInterest?: unknown }) | undefined;
        const constraints = navigator.mediaDevices?.getSupportedConstraints?.() as (MediaTrackSupportedConstraints & { pointsOfInterest?: boolean }) | undefined;
        setFocusSupported(!!showVideo && (native || (!!track && !!(caps?.pointsOfInterest || constraints?.pointsOfInterest) && !!caps?.focusMode?.includes('single-shot'))));
    }, [facingMode, cameraStatus, cameraOn, activeCameraId,native]);

    useEffect(() => {
        const stopFly = () => {
            cancelAnimationFrame(flyFrame.current);
            flyAnimation.current?.cancel(); flyFade.current?.cancel(); cardArrival.current?.cancel();
            flyAnimation.current = null; flyFade.current = null; cardArrival.current = null;
            flyNode.current?.remove(); flyNode.current = null;
        };
        let completionTimer:ReturnType<typeof setTimeout>|undefined;
        const progress=(phase:'idle'|'capture'|'saving'|'complete')=>{
            const el=captureProgressRef.current;if(!el)return;
            el.dataset.phase=phase;
            el.setAttribute('aria-hidden',String(phase==='idle'));
        };
        const failed=()=>{clearTimeout(completionTimer);progress('idle');};
        const saving=()=>progress('saving');
        const flash = () => {
            clearTimeout(completionTimer);stopFly();progress('capture');
            flashAnimation.current?.cancel();
            if (!flashRef.current || reduced()) return;
            flashAnimation.current = flashRef.current.animate([{opacity:.48},{opacity:0}], {duration:125, easing:'ease-out'});
        };
        const saved = (event: Event) => {
            stopFly();clearTimeout(completionTimer);
            if(reduced()){progress('idle');return;}
            progress('complete');
            // This is visual feedback only; persistence and shutter availability never wait.
            completionTimer=setTimeout(()=>{progress('idle');beginFlight(event);},140);
        };
        const beginFlight = (event: Event) => {
            const { id, rect } = (event as CustomEvent<{id:string; rect:DOMRect}>).detail;
            // Wait for lazy thumbnail decode and gallery scroll without holding the shutter.
            const started=performance.now();
            const fly=()=>{
                const card=Array.from(document.querySelectorAll<HTMLElement>('.gallery-strip [data-card-id]')).find(el=>el.dataset.cardId===id);
                const img=card?.querySelector('img'), rail=card?.closest('.gallery-strip');
                const dest=card?.getBoundingClientRect(), bounds=rail?.getBoundingClientRect();
                if(!card||!img||!dest||!bounds||!rect.width||!rect.height||!img.complete||!img.naturalWidth||dest.left<bounds.left-1||dest.right>bounds.right+1||!dest.width){
                    if(performance.now()-started<600)flyFrame.current=requestAnimationFrame(fly);
                    return;
                }
                const ghost=new Image();ghost.src=img.src;ghost.className='capture-flight';ghost.alt='';ghost.setAttribute('aria-hidden','true');
                // Use the final thumbnail's aspect ratio throughout: no visible squash or resize phase.
                const w=Math.min(142,rect.width*.48),h=w*dest.height/dest.width;
                const x=rect.left+(rect.width-w)/2,y=rect.top+(rect.height-h)/2;
                Object.assign(ghost.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
                document.body.appendChild(ghost);flyNode.current=ghost;
                const dx=dest.left+dest.width/2-x-w/2,dy=dest.top+dest.height/2-y-h/2;
                const scale=dest.width/w, duration=620;
                // A single continuous motion curve controls position and uniform scale together.
                // No pause at the center, no intermediate trajectory or easing reset.
                const motion=ghost.animate([
                    {transform:'translate3d(0,0,0) scale(1)'},
                    {transform:`translate3d(${dx}px,${dy}px,0) scale(${scale})`}
                ],{duration,easing:'cubic-bezier(.32,.12,.24,1)',fill:'forwards'});
                flyAnimation.current=motion;
                // Only the very end blends into the stationary thumbnail; movement never stops early.
                flyFade.current=ghost.animate([{opacity:1,offset:0},{opacity:1,offset:.8},{opacity:0,offset:1}],{duration,easing:'linear',fill:'forwards'});
                cardArrival.current=card.animate([{opacity:.15,offset:0},{opacity:.15,offset:.8},{opacity:1,offset:1}],{duration,easing:'linear'});
                const finish=()=>{ghost.remove();if(flyNode.current===ghost)flyNode.current=null;};
                void motion.finished.then(finish).catch(finish);
            };
            flyFrame.current=requestAnimationFrame(fly);
        };
        window.addEventListener('timestamp-capture-start',flash);
        window.addEventListener('timestamp-capture-saved',saved);
        window.addEventListener('timestamp-capture-saving',saving);
        window.addEventListener('timestamp-capture-failed',failed);
        return () => { clearTimeout(completionTimer);window.removeEventListener('timestamp-capture-saving',saving);window.removeEventListener('timestamp-capture-failed',failed);window.removeEventListener('timestamp-capture-start',flash); window.removeEventListener('timestamp-capture-saved',saved); flashAnimation.current?.cancel(); stopFly(); clearTimeout(focusTimer.current); focusGeneration.current++; };
    }, []);
    async function focusAt(x: number, y: number) {
        const video = videoRef.current, frame = viewfinderRef.current;
        if(native){
            if(!showVideo||!frame)return;
            const r=frame.getBoundingClientRect();
            const g=getLiveOutputGeometry(r.width,r.height,settings).source;
            const u=(x-r.left-g.x)/g.w,v=(y-r.top-g.y)/g.h;
            if(u<0||u>1||v<0||v>1){hideFocusLater();return;}
            const token=++focusGeneration.current;
            focusBusy.current=true;clearTimeout(focusTimer.current);
            const anchor={x:x-r.left,y:y-r.top};focusAnchor.current=anchor;setFocus(anchor);
            hideFocusLater();
            try{await nativeCamera.focus({x:u,y:v});}
            catch{if(token===focusGeneration.current&&!exposureAvailable)setFocus(null);}
            finally{if(token===focusGeneration.current){focusBusy.current=false;if(!exposureDrag.current&&!points.current.size)hideFocusLater();}}
            return;
        }
        const track = (video?.srcObject as MediaStream | null)?.getVideoTracks()[0];
        if (!focusSupported || focusBusy.current || !track || !video || !frame || !video.videoWidth || !video.videoHeight) return;
        const rect = (video.parentElement??frame).getBoundingClientRect(), crop = calculateCoverCrop(video.videoWidth,video.videoHeight,rect.width,rect.height);
        if(x<rect.left||x>rect.right||y<rect.top||y>rect.bottom)return;
        const frameRect=frame.getBoundingClientRect();
        const u = Math.max(0,Math.min(1,(x-rect.left)/rect.width)), v = Math.max(0,Math.min(1,(y-rect.top)/rect.height));
        const rawX = ((facingMode === 'user' ? 1-u : u)-.5)*crop.sw/Math.max(1,zoomRef.current) + video.videoWidth/2;
        const rawY = (v-.5)*crop.sh/Math.max(1,zoomRef.current) + video.videoHeight/2;
        const generation = ++focusGeneration.current;
        focusBusy.current = true;
        clearTimeout(focusTimer.current);
        setFocus({x:rect.left-frameRect.left+Math.max(25,Math.min(rect.width-25,u*rect.width)),y:rect.top-frameRect.top+Math.max(25,Math.min(rect.height-25,v*rect.height))});
        try {
            await track.applyConstraints({ advanced: [{ focusMode:'single-shot', pointsOfInterest:[{ x:rawX/video.videoWidth,y:rawY/video.videoHeight }] } as MediaTrackConstraintSet] });
        } catch {
            if (generation === focusGeneration.current) { setFocusSupported(false); setFocus(null); }
        } finally {
            if (generation === focusGeneration.current) { focusBusy.current = false; focusTimer.current = setTimeout(() => setFocus(null),850); }
        }
    }
    const distance = () => {
        const [a,b] = [...points.current.values()];
        return a && b ? Math.hypot(a.x-b.x,a.y-b.y) : 0;
    };
    const pointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!showVideo || e.button !== 0 || points.current.size >= 2 || (e.target as HTMLElement).closest('button,select,option')) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        points.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if (points.current.size === 1) {
            clearTimeout(focusTimer.current);
            gesture.current = {distance:0,zoom:zoomRef.current,pinched:false,x:e.clientX,y:e.clientY,time:performance.now(),exposureStart:exposureRef.current.index,slider:!!(e.target as HTMLElement).closest('.camera-exposure')};
        }
        if (points.current.size === 2 && gesture.current) {
            gesture.current = {...gesture.current,distance:Math.max(1,distance()),zoom:zoomRef.current,pinched:true};
            exposureDrag.current=false;setExposureDragging(false);clearTimeout(focusTimer.current);
            // Pinch never changes the last tapped focus point.
        }
    };
    const pointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!points.current.has(e.pointerId)) return;
        points.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
        const g = gesture.current;
        if(points.current.size===2&&g?.pinched){setCameraZoom(g.zoom*distance()/g.distance);return;}
        if(!g||g.pinched||points.current.size!==1)return;
        const dx=e.clientX-g.x,dy=e.clientY-g.y;
        if(Math.hypot(dx,dy)>=9)g.moved=true;
        if(!native||!exposureAvailable)return;
        if(!g.exposing&&Math.abs(dy)>9&&Math.abs(dy)>Math.abs(dx)*1.15){
            g.exposing=true;exposureDrag.current=true;setExposureDragging(true);clearTimeout(focusTimer.current);
            // Exposure is independent of focus: restore only the last tapped marker.
            // Without a prior tap, show the standalone exposure slider, never invent a focus point.
            if(focusAnchor.current)setFocus(focusAnchor.current);
        }
        if(g.exposing){clearTimeout(focusTimer.current);updateExposure(g.exposureStart-dy*(exposureRef.current.max-exposureRef.current.min)/240);}

    };
    const pointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!points.current.has(e.pointerId)) return;
        const g = gesture.current;
        points.current.delete(e.pointerId);
        if (!points.current.size) {
            gesture.current = null;
            if(g?.exposing){exposureDrag.current=false;setExposureDragging(false);hideFocusLater();return;}
            if(e.type==='pointerup'&&g&&!g.pinched&&!g.moved&&!g.slider&&performance.now()-g.time<400&&Math.hypot(e.clientX-g.x,e.clientY-g.y)<9)
                void focusAt(e.clientX,e.clientY);
            else hideFocusLater();
        }
    };

    // Listen for import event from Topbar
    useEffect(() => {
        const handleImport = async (e: Event) => {
            const files = (e as CustomEvent).detail as FileList;
            const importEvent = new CustomEvent('do-import', { detail: files });
            window.dispatchEvent(importEvent);
        };

        window.addEventListener('import-files', handleImport);
        return () => window.removeEventListener('import-files', handleImport);
    }, []);

    const getHintText = () => {
        if (!cameraOn) return 'กล้องปิดอยู่ — ยังนำเข้ารูปได้';
        switch (cameraStatus) {
            case 'starting':
                return 'กำลังเปิดกล้อง...';
            case 'denied':
                return 'กรุณาอนุญาตการใช้กล้อง';
            case 'error':
                return 'ไม่สามารถเปิดกล้องได้';
            default:
                return null;
        }
    };

    const hintText = getHintText();
    return (
        <main className="stage">
            <div className="viewfinder-container">
                <div
                    ref={viewfinderRef}
                    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd} onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd}
                    className={`viewfinder ${facingMode === 'user' ? 'front-camera' : ''}`}
                >
                    <div className="camera-source">
                    <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        data-switching={cameraStatus==='starting'?'true':'false'}
                        className={showVideo&&!native ? 'camera-live' : 'camera-hidden'}
                    />
                    </div>
                    {showVideo && <LiveOverlay videoRef={videoRef} frameRef={viewfinderRef} settings={settings} active={state.activeModal==='none' && !state.importProgress && !state.downloadProgress}/>}

                    {transition&&<div ref={transitionRef} className="camera-switch-transition" aria-hidden="true">
                        {transition.dataUrl?<img src={transition.dataUrl} alt="" style={{transform:'scale('+Math.max(1.04,transition.native?1.04:transition.zoom*1.04)+')'+(transition.mirror?' scaleX(-1)':'')}}/>:<span className="camera-switch-spinner"/>}
                    </div>}
                    {hintText && !(transition&&cameraStatus==='starting') && (
                        <div className="viewfinder-hint">
                            {hintText}
                        </div>
                    )}

                    {handCircle&&<div className="gesture-hand-ring" data-phase={handCountdown?'countdown':'confirm'} style={{transform:`translate3d(${handCircle.x-handCircle.diameter/2}px,${handCircle.y-handCircle.diameter/2}px,0)`,width:handCircle.diameter,height:handCircle.diameter}} aria-hidden="true">
                        <GestureRing progress={handStatus?.progress??0} confirming={handStatus?.state==='confirming'||(handStatus?.progress??0)>0} gesture={(handStatus?.handId??'')+':'+(handStatus?.gesture??'')} diameter={handCircle.diameter} holdMs={normalizeGestureHold(settings.gestureHoldMs)} countdown={handCountdown} onComplete={fireGestureShutter}/>
                    </div>}
                    {handActive&&(handStatus?.state==='error'||handFrameTimeout)&&<div className="gesture-recognition-indicator" role="status"><Hand size={16}/><span>{handStatus?.state==='error'?'เปิด AI ไม่สำเร็จ':'ไม่ได้รับผลจาก AI'}</span></div>}
                    <div ref={flashRef} className="camera-flash" aria-hidden="true" />
                    <div ref={captureProgressRef} className="capture-progress" data-phase="idle" aria-hidden="true" role="progressbar" aria-label="กำลังบันทึกภาพ">
                        <svg viewBox="0 0 48 48" aria-hidden="true">
                            <circle className="capture-progress-track" cx="24" cy="24" r="19"/>
                            <circle className="capture-progress-arc" cx="24" cy="24" r="19" pathLength="100"/>
                            <path className="capture-progress-check" d="M17 24l5 5 9-10"/>
                        </svg>
                    </div>
                    {showVideo && focus && <span className="camera-focus-ring" aria-label="กำลังโฟกัส" style={{left:focus.x,top:focus.y}} />}
                    {showVideo&&(focus||exposureDragging)&&native&&exposureAvailable&&(()=>{
                        const frame=viewfinderRef.current;
                        const fw=frame?.clientWidth??0,fh=frame?.clientHeight??0;
                        const anchor=focus??focusAnchor.current;
                        const left=anchor?Math.max(19,Math.min(fw-19,anchor.x>fw-80?anchor.x-49:anchor.x+49)):Math.max(19,fw-32);
                        const top=Math.max(57,Math.min(fh-57,anchor?.y??fh/2));
                        const percent=(exposure.max-exposure.index)/(exposure.max-exposure.min)*100;
                        const ev=exposure.index*exposure.step;
                        return <div className={'camera-exposure'+(exposureDragging?' is-adjusting':'')} style={{left,top}}
                            role="slider" tabIndex={0} aria-label="ชดเชยแสง" aria-orientation="vertical"
                            aria-valuemin={exposure.min} aria-valuemax={exposure.max} aria-valuenow={exposure.index}
                            aria-valuetext={(ev>0?'+':'')+ev.toFixed(1)+' EV'}
                            onKeyDown={e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();updateExposure(exposure.index+(e.key==='ArrowUp'?1:-1));hideFocusLater();}}}>
                            <span className="camera-exposure-track"><span className="camera-exposure-zero" style={{top:(exposure.max/(exposure.max-exposure.min))*100+'%'}}/>
                                <span className="camera-exposure-thumb" style={{top:percent+'%'}}><Sun size={20}/></span></span>
                            {exposureDragging&&<span className="camera-exposure-value">{(ev>0?'+':'')+ev.toFixed(1)+' EV'}</span>}
                        </div>;
                    })()}
                    {cameraOn && <CameraLensPicker inputs={cameraDevices} facing={facingMode} activeId={activeCameraId}
                        enabled={showVideo && state.activeModal === 'none' && !state.importProgress && !state.downloadProgress}
                        onSelect={manualSelect}/>}
                    {showVideo && <button className="camera-zoom-indicator" type="button" aria-label={`ซูม ${zoom.toFixed(1)} เท่า · แตะเพื่อเปลี่ยนระดับ`} title="เปลี่ยนระดับซูม" onClick={cycleZoom}>{zoom.toFixed(1)}×</button>}

                </div>
            </div>
        </main>
    );
}
