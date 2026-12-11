import { useBackHandler } from '../../lib/backNavigation';
import { chooseDownloadMode, confirmAction } from '../common/ConfirmDialog';
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Layers, Download, LoaderCircle, LocateFixed, Map, MapPin, Search, Timer, Trash2, X } from 'lucide-react';
import { memo, useMemo, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { getPreview, prioritizePreviewMotion, waitForPreviewQuiet } from '../../lib/previewCache';
import { downloadOne } from '../../lib/download';
import { finishDownload } from '../../lib/downloadCleanup';
import { log } from '../../lib/logger';
import { getCurrentPosition, resolveLocationQuery, reverseGeocodeDetails } from '../../lib/geocoding';
import type { DownloadFormat, Photo, Settings as AppSettings } from '../../types';
import DateTimeWheelPicker from '../common/DateTimeWheelPicker';
import { vibrateForDrawerSnap } from '../../lib/deviceFeedback';
import { drawerSnapOrder, readDrawerSnap, resolveDrawerSnap, nearestDrawerSnap, type DrawerSnap, type DrawerPoint } from '../../lib/previewDrawerSnap';

// Keep only the current photo and its two neighbours rendered at preview resolution.
const PreviewSlide=memo(function PreviewSlide({ photo, settings, relative, group, expanded, allowRender }: {
    photo: Photo; settings: AppSettings; relative: number; group?:Photo[]; expanded?:boolean; allowRender:boolean;
}) {
    const canvas=useRef<HTMLCanvasElement>(null);
    const [ready,setReady]=useState(false);
    const [failed,setFailed]=useState(false);
    const active=useRef(relative===0);
    active.current=relative===0;
    const request=useRef(0);
    useEffect(()=>{
        if(!allowRender)return;
        const token=++request.current;
        setFailed(false);
        const load=()=>{void getPreview(photo,settings,active.current?0:1).then(async result=>{
            await waitForPreviewQuiet();
            if(token!==request.current||!canvas.current)return;
            const el=canvas.current;
            el.width=result.width;el.height=result.height;
            el.getContext('2d',{alpha:false})?.drawImage(result,0,0);
            setReady(true);
        }).catch(error=>{if(token===request.current){setFailed(true);console.error('Preview render failed:',error);}});};
        const timer=active.current?undefined:setTimeout(load,180);
        if(active.current)load();
        return()=>{request.current++;clearTimeout(timer);};
    },[photo,settings,allowRender]);
    useEffect(()=>{
        if(allowRender&&relative===0&&!ready)void getPreview(photo,settings,0).catch(()=>{});
        if(relative!==0&&canvas.current)canvas.current.style.transform='';
    },[relative,ready,photo,settings,allowRender]);
    const stack=group&&group.length>1;
    const ratio=settings.outputMode==='preset'?settings.presetSize.w/settings.presetSize.h:photo.width/photo.height;
    const rear=stack?group.filter(p=>p.id!==photo.id).slice(0,2):[];
    return <div className="preview-slide" data-relative={relative} data-group={stack?'true':undefined} data-expanded={expanded?'true':undefined} aria-hidden={relative!==0} style={{left:(relative*100)+'%'}}>
        {rear.map((member,i)=><div key={member.id} className="preview-stack-rear" data-stack-index={i+1} aria-hidden="true" style={{aspectRatio:ratio, '--stack-index':i+1,'--stack-ratio':ratio,zIndex:2-i} as React.CSSProperties}>
            {member.thumbUrl&&<img src={member.thumbUrl} alt="" draggable={false}/>}
        </div>)}
        <div className="preview-stack-front">
        {!ready&&photo.thumbUrl&&<div className="preview-placeholder-frame" style={{'--preview-ratio':ratio} as React.CSSProperties}><img className="preview-placeholder" src={photo.thumbUrl} alt="" draggable={false}
            style={{objectFit:settings.outputMode==='preset'&&settings.fitMode==='cover'?'cover':'contain'}}/></div>}
        <canvas ref={canvas} className={relative===0?'active-preview-canvas':''} style={{visibility:ready?'visible':'hidden'}}/>
        {!ready&&!failed&&!photo.thumbUrl&&<span className="loading-spinner" aria-hidden="true"/>}
        {failed&&<span className="preview-load-error">เปิดภาพไม่สำเร็จ</span>}
        </div>
    </div>;
});

export default function PreviewModal() {
    const { state, dispatch, closeModal, updatePhoto, trashPhotos, showToast } = useApp();
    const trackRef = useRef<HTMLDivElement>(null);
    const offsetRef = useRef(0);
    const motionRef = useRef<Animation | null>(null);
    const navigationPending = useRef(false);
    const groupMotion=useRef<Animation[]>([]);
    const groupMotionToken=useRef(0);
    const covers=useRef(new globalThis.Map<string,string>());
    const drawerRef=useRef<HTMLDivElement>(null);
    const drawerMotion=useRef<Animation|null>(null);
    const drawerPointer=useRef<{id:number;y:number;origin:number;max:number;points:DrawerPoint[];level:DrawerSnap;moved:boolean;lastTick:number}|null>(null);
    const drawerToken=useRef(0);
    const autoDrawerKey=useRef<string|null>(null);
    const preferredDrawer=useRef<DrawerSnap>(readDrawerSnap());
    const [drawerLevel,setDrawerLevel]=useState<DrawerSnap>('closed');
    const drawerLevelRef=useRef<DrawerSnap>('closed');
    const drawerTapDirection=useRef<1|-1>(1);
    const [settingsOpen,setSettingsOpen]=useState(false);
    const [drawerMounted,setDrawerMounted]=useState(false);
    const [entryReady,setEntryReady]=useState(false);
    // Let the compositor finish the opening motion before requesting full
    // originals or building the hidden neighbouring photo canvases.
    useLayoutEffect(()=>{
        const sheet=modalRef.current;
        if(!sheet)return;
        let disposed=false,frame=0,timeout:ReturnType<typeof setTimeout>|undefined;
        const finish=()=>{
            if(disposed)return;
            clearTimeout(timeout);setEntryReady(true);
        };
        if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){finish();return;}
        prioritizePreviewMotion(320);
        frame=requestAnimationFrame(()=>{
            if(disposed)return;
            const motions=sheet.getAnimations().filter(a=>a.playState==='running'||a.pending);
            if(!motions.length){finish();return;}
            void Promise.all(motions.map(a=>a.finished.catch(()=>{}))).then(finish);
            timeout=setTimeout(finish,420);
        });
        return()=>{disposed=true;cancelAnimationFrame(frame);clearTimeout(timeout);};
    },[]);
    const [drawerMoving,setDrawerMoving]=useState(false);
    const drawerMovingRef=useRef(false);
    const groupReveal=useRef<number|null>(null);
    const lastPhoto=useRef<Photo>();
    const lastSequence=useRef<string[]>([]);
    // Use the exact group snapshot supplied by the gallery, including groups
    // with only one surviving member. Do not independently parse persisted data.
    const groupDefinitions=state.previewGroups;
    const [transitioning, setTransitioning] = useState(false);
    // Keep the old frame only for the short removal transition, never an original blob.
    const removal = useRef<{target:string; direction:number; outgoing:HTMLCanvasElement|null}|null>(null);
    const removalAnimations = useRef<Animation[]>([]);
    const removalTimer = useRef<ReturnType<typeof setTimeout>>();
    const removalOverlay = useRef<HTMLCanvasElement|null>(null);
    const downloadFlight = useRef<{node:HTMLCanvasElement;animations:Animation[];finish:()=>void}|null>(null);
    const downloadButtonRef=useRef<HTMLButtonElement>(null);
    const downloadSaved=useRef(false);
    const [savingMotion,setSavingMotion]=useState(false);
    function clearDownloadFlight(){
        const flight=downloadFlight.current;
        if(flight){downloadFlight.current=null;flight.animations.forEach(a=>a.cancel());flight.finish();releaseSnapshot(flight.node);}
        viewportRef.current?.removeAttribute('data-download-flight');
    }
    const [removalTransition,setRemovalTransition] = useState(false);
    function clearRemovalVisuals() {
        clearTimeout(removalTimer.current);
        removalAnimations.current.forEach(a=>a.cancel());
        removalAnimations.current=[];
        const overlay=removalOverlay.current;
        if(overlay){overlay.remove();overlay.width=0;overlay.height=0;removalOverlay.current=null;}
    }
    function releaseSnapshot(frame:HTMLCanvasElement|null) {
        if(frame){frame.remove();frame.width=0;frame.height=0;}
    }
    const setOffset = (x: number) => {
        offsetRef.current = x;
        if (trackRef.current) trackRef.current.style.transform = `translate3d(${x}px,0,0)`;
    };
    const viewportRef = useRef<HTMLDivElement>(null);
    const modalRef = useRef<HTMLDivElement>(null);
    const backdropRef = useRef<HTMLDivElement>(null);
    const shadeRef = useRef<HTMLDivElement>(null);
    const zoomMotion = useRef<Animation | null>(null);
    const dismissMotion = useRef<Animation | null>(null);
    const backdropMotion = useRef<Animation | null>(null);
    const grip = useRef<{id:number;y:number;time:number;lastY:number;lastTime:number;speed:number}|null>(null);
    const dismissY = useRef(0);
    const closing = useRef(false);
    const [closingView, setClosingView] = useState(false);
    const lastTap = useRef<{x:number;y:number;time:number}|null>(null);
    const tapStart = useRef<{x:number;y:number;time:number}|null>(null);
    const panVelocity = useRef({x:0,y:0,lastX:0,lastY:0,time:0});
    const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const transformRef = useRef({ zoom: 1, x: 0, y: 0 });

    const [downloadFormat, setDownloadFormat] = useState<DownloadFormat>('jpeg');
    const [jpegQuality, setJpegQuality] = useState(0.92);
    const [isDownloading, setIsDownloading] = useState(false);
    const [isDeleting,setIsDeleting]=useState(false);
    const actionLock=useRef(false);
    const [isLoadingGPS, setIsLoadingGPS] = useState(false);
    const [locationQuery, setLocationQuery] = useState('');
    const [isSearchingLocation, setIsSearchingLocation] = useState(false);
    const [remarkDraft, setRemarkDraft] = useState('');
    const [zoomed,setZoomed]=useState(false);
    const zoomedRef=useRef(false);
    const gestureWidth=useRef(1);
    const pointersRef = useRef(new globalThis.Map<number, { x: number; y: number }>());
    const swipeRef = useRef<{ id: number; x: number; y: number; axis: "x" | "y" | null; lastX: number; lastTime: number; speed: number } | null>(null);
    const gestureRef = useRef({ startX: 0, startY: 0, startPanX: 0, startPanY: 0, startDistance: 0, startZoom: 1, centerX: 0, centerY: 0 });

    const photoById=useMemo(()=>new globalThis.Map(state.photos.map(p=>[p.id,p])),[state.photos]);
    const livePhoto=photoById.get(state.previewPhotoId??'');
    if(livePhoto)lastPhoto.current=livePhoto;
    const photo=livePhoto??(lastPhoto.current?.id===state.previewPhotoId?lastPhoto.current:undefined);
    const membership=useMemo(()=>new globalThis.Map(groupDefinitions.flatMap(g=>g.members.map(id=>[id,g.id] as const))),[groupDefinitions]);
    const blocks=useMemo(()=>{
        const members=new globalThis.Map<string,Photo[]>();
        for(const p of state.photos){
            const group=membership.get(p.id);
            if(group){
                let list=members.get(group);
                if(!list){list=[];members.set(group,list);}
                list.push(p);
            }
        }
        return state.photos.flatMap(p=>{
            const group=membership.get(p.id), items=group?members.get(group)!:[p];
            return items[0]?.id===p.id?[{groupId:group??null,items}]:[];
        });
    },[state.photos,membership]);
    const expandedGroup=state.previewGroupId;
    const currentBlock=blocks.find(b=>b.items.some(p=>p.id===photo?.id));
    const collapsedGroup=!expandedGroup&&!!currentBlock&&currentBlock.items.length>1;
    const currentGroup=expandedGroup?blocks.find(b=>b.groupId===expandedGroup):currentBlock;
    const blockCover=(b:{groupId:string|null;items:Photo[]})=>{
        const cover=b.groupId?covers.current.get(b.groupId):undefined;
        return b.items.find(p=>p.id===cover)?.id??b.items[0].id;
    };
    const liveSequence=expandedGroup?(currentGroup?.items.map(p=>p.id)??[]):blocks.map(blockCover);
    if(livePhoto)lastSequence.current=liveSequence;
    const sequence=livePhoto?liveSequence:lastSequence.current;
    const position = sequence.indexOf(state.previewPhotoId ?? '');
    const busy = isDownloading || isDeleting || isLoadingGPS || isSearchingLocation || removalTransition || drawerMoving;
    const drawerLevels=drawerSnapOrder(state.settings.showRemark,state.settings.locationEnabled);
    const drawerIndex=Math.max(0,drawerLevels.indexOf(drawerLevel));

    useLayoutEffect(()=>{
        const drawer=drawerRef.current;
        if(drawer)drawer.inert=!settingsOpen||drawerMoving;
    },[settingsOpen,drawerMoving,collapsedGroup]);
    useEffect(()=>{
        if(!collapsedGroup)return;
        drawerLevelRef.current='closed';setDrawerLevel('closed');setSettingsOpen(false);markDrawerMoving(false);
    },[collapsedGroup]);
    useEffect(() => {
        setRemarkDraft(photo?.remark ?? '');
    }, [photo?.id, photo?.remark]);

    useLayoutEffect(() => {
        // Rebase the keyed slides only after React has committed the new active photo.
        motionRef.current?.cancel(); motionRef.current = null;
        resetGroupMotion();
        navigationPending.current = false;
        setOffset(0); setTransitioning(false);
        zoomMotion.current?.cancel(); zoomMotion.current = null; lastTap.current = null; tapStart.current = null;
        pointersRef.current.clear(); swipeRef.current = null;
        transformRef.current = { zoom: 1, x: 0, y: 0 };
        zoomedRef.current=false;setZoomed(false); setLocationQuery('');
        const activeCanvas=viewportRef.current?.querySelector<HTMLCanvasElement>('.active-preview-canvas');
        if(activeCanvas)activeCanvas.style.transform='';
        const pending=removal.current;
        if(!pending || pending.target!==photo?.id)return;
        removal.current=null;
        clearDownloadFlight();
        clearRemovalVisuals();
        navigationPending.current=true;
        setTransitioning(true);setRemovalTransition(true);
        const viewport=viewportRef.current;
        const incoming=viewport?.querySelector<HTMLElement>('.preview-slide[data-relative="0"]');
        const finish=()=>{
            clearRemovalVisuals();
            navigationPending.current=false;
            setTransitioning(false);setRemovalTransition(false);
        };
        // Keep a short tap guard even when system animations are disabled.
        if(reducedMotion()||!viewport||!incoming||typeof incoming.animate!=='function'){
            releaseSnapshot(pending.outgoing);
            removalTimer.current=setTimeout(finish,250);
            return;
        }
        const distance=Math.min(96,viewport.clientWidth*.24)*pending.direction;
        const duration=380;
        const easing='cubic-bezier(.2,.7,.25,1)';
        if(pending.outgoing){
            const old=pending.outgoing;
            viewport.appendChild(old);removalOverlay.current=old;
            removalAnimations.current.push(old.animate([
                {transform:'translate3d(0,0,0)',opacity:1},
                {transform:`translate3d(${-distance}px,0,0)`,opacity:0}
            ],{duration,easing,fill:'forwards'}));
        }
        removalAnimations.current.push(incoming.animate([
            {transform:`translate3d(${distance}px,0,0)`,opacity:.25},
            {transform:'translate3d(0,0,0)',opacity:1}
        ],{duration,easing,fill:'both'}));
        // The safety lock survives React's normal slide rebase and a dropped animation frame.
        removalTimer.current=setTimeout(finish,duration+80);
    }, [photo?.id,expandedGroup]);
    // Restore the user's semantic snap, not a stale pixel height. Keep the
    // thumbnail-first opening; mounting controls does not modify photo data.
    useEffect(()=>{
        if(!entryReady||!photo||transitioning||removalTransition||drawerMovingRef.current||navigationPending.current||closing.current)return;
        if(collapsedGroup){autoDrawerKey.current=null;return;}
        const key=photo.id+'|'+(expandedGroup??'');
        if(autoDrawerKey.current===key)return;
        if(!drawerMounted){setDrawerMounted(true);return;}
        autoDrawerKey.current=key;
        const target=resolveDrawerSnap(preferredDrawer.current,drawerLevels);
        void settleDrawer(target,false,false);
    },[entryReady,photo?.id,expandedGroup,collapsedGroup,drawerMounted,transitioning,removalTransition,drawerMoving]);
    useEffect(()=>{
        const sheet=modalRef.current,controls=drawerRef.current?.querySelector<HTMLElement>('.preview-controls');
        if(!sheet||!controls)return;
        const observer=new ResizeObserver(()=>{
            if(drawerMovingRef.current||closing.current||!settingsOpen)return;
            const points=drawerPoints(),level=resolveDrawerSnap(drawerLevelRef.current,points.map(p=>p.key));
            const point=points.find(p=>p.key===level);
            if(point){drawerHeight(Math.min(point.height,drawerMaximum()));scrollToSnap(point);}
        });
        observer.observe(sheet);controls.querySelectorAll('.preview-section').forEach(el=>observer.observe(el));
        return()=>observer.disconnect();
    },[settingsOpen,collapsedGroup,drawerMounted,state.settings.showRemark,state.settings.locationEnabled]);
    useEffect(() => () => {
        motionRef.current?.cancel(); motionRef.current = null; navigationPending.current = false;
        zoomMotion.current?.cancel(); dismissMotion.current?.cancel(); backdropMotion.current?.cancel();
        resetGroupMotion();
        drawerToken.current++;drawerMotion.current?.cancel();drawerMotion.current=null;
        clearDownloadFlight();
        clearRemovalVisuals();
        if(removal.current)releaseSnapshot(removal.current.outgoing);
        removal.current=null;
    }, []);
    useBackHandler(60,()=>{
        if (!photo) {closeModal();return true;}
        if(busy || actionLock.current || navigationPending.current || closing.current)return true;
        if(transformRef.current.zoom>1.001){animateTransform(1,0,0);return true;}
        if(settingsOpen){void settleDrawer('closed',false,false);return true;}
        void requestClose();
        return true;
    });
    if (!photo) return null;

    const hasUnsavedRemark = () => !collapsedGroup && state.settings.showRemark && remarkDraft.trim() !== (photo.remark ?? '').trim();
    function setDismiss(y: number) {
        dismissY.current = Math.max(0,y);
        if (modalRef.current) modalRef.current.style.transform = `translate3d(0,${dismissY.current}px,0)`;
        if (shadeRef.current) shadeRef.current.style.opacity = String(Math.max(0,1-dismissY.current/Math.max(1,modalRef.current?.offsetHeight??600)));
    }
    function restoreDismiss() {
        dismissMotion.current?.cancel(); backdropMotion.current?.cancel();
        const modal = modalRef.current, y = dismissY.current;
        const shade = shadeRef.current;
        const opacity = shade ? getComputedStyle(shade).opacity : '1';
        setDismiss(0);
        if (!modal || !y || reducedMotion()) return;
        dismissMotion.current = modal.animate([{transform:`translate3d(0,${y}px,0)`},{transform:'translate3d(0,0,0)'}],{duration:180,easing:'cubic-bezier(.2,.8,.2,1)'});
        if(shade)backdropMotion.current=shade.animate([{opacity},{opacity:1}],{duration:180,easing:'ease-out'});
    }
    function gripStart(e:React.PointerEvent<HTMLDivElement>) {
        if(e.button!==0 || busy || actionLock.current || navigationPending.current || closing.current || pointersRef.current.size || grip.current)return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dismissMotion.current?.cancel();backdropMotion.current?.cancel();
        interruptGroupMotion();setDismiss(0);
        const now=performance.now();
        grip.current={id:e.pointerId,y:e.clientY,time:now,lastY:e.clientY,lastTime:now,speed:0};
    }
    function gripMove(e:React.PointerEvent<HTMLDivElement>) {
        const g=grip.current;if(!g || g.id!==e.pointerId)return;
        const now=performance.now();
        g.speed=(e.clientY-g.lastY)/Math.max(1,now-g.lastTime);g.lastY=e.clientY;g.lastTime=now;
        if(expandedGroup)setGroupReveal(1-Math.max(0,e.clientY-g.y)/110);
        else setDismiss(Math.max(0,e.clientY-g.y));
    }
    function gripEnd(e:React.PointerEvent<HTMLDivElement>) {
        const g=grip.current;if(!g || g.id!==e.pointerId)return;
        grip.current=null;
        const dy=e.clientY-g.y;
        if(e.type==='pointerup' && (dy>90 || (dy>28 && g.speed>.55 && performance.now()-g.lastTime<100))){
            if(expandedGroup)void togglePreviewGroup(false);else void requestClose();
        }else {restoreDismiss();restoreGroupReveal();}
    }
    function revealCard(): HTMLElement | undefined {
        const rail = document.querySelector<HTMLElement>('.gallery-strip');
        if (!rail) return;
        const card = Array.from(rail.querySelectorAll<HTMLElement>('[data-card-id]')).find(el => el.dataset.cardId === photo!.id)
            ?? Array.from(rail.querySelectorAll<HTMLElement>('[data-card-id]')).find(el => {
                try {
                    const groups = JSON.parse(localStorage.getItem('timestamp-photo-groups') ?? '[]') as {id:string;members:string[]}[];
                    return groups.some(g => g.id === el.dataset.cardId && g.members?.includes(photo!.id));
                } catch { return false; }
            });
        if (!card) return;
        const a = card.getBoundingClientRect(), b = rail.getBoundingClientRect();
        if (a.left < b.left || a.right > b.right) rail.scrollLeft += a.left + a.width/2 - b.left - b.width/2;
        return card;
    }
    async function requestClose(_swipe = false, force = false) {
        if (closing.current || (!force&&(busy || actionLock.current || navigationPending.current))) { restoreDismiss(); return; }
        if (!force&&hasUnsavedRemark()) {
            restoreDismiss(); actionLock.current=true;
            const accepted=await confirmAction({title:'Remark ยังไม่ได้บันทึก',message:'ต้องการปิดรูปโดยไม่บันทึกข้อความที่แก้ไขหรือไม่?',action:'ปิดโดยไม่บันทึก',kind:'warning'});
            actionLock.current=false;
            if(!accepted)return;
        }
        closing.current = true;
        if(!force)revealCard();
        if (reducedMotion() || !modalRef.current) { closeModal(); return; }
        setClosingView(true);
        prioritizePreviewMotion(270);
        zoomMotion.current?.cancel();
        const modal = modalRef.current;
        const start=getComputedStyle(modal).transform;
        const shade=shadeRef.current;
        const opacity=shade?getComputedStyle(shade).opacity:'1';
        dismissMotion.current?.cancel();backdropMotion.current?.cancel();
        const motion=modal.animate([{transform:start==='none'?'translate3d(0,0,0)':start},{transform:`translate3d(0,${modal.offsetHeight+24}px,0)`}],{duration:230,easing:'cubic-bezier(.4,0,.85,.6)',fill:'forwards'});
        if(shade)backdropMotion.current=shade.animate([{opacity},{opacity:0}],{duration:230,easing:'ease-out',fill:'forwards'});
        dismissMotion.current=motion;
        void motion.finished.then(()=>closeModal()).catch(()=>{});
    }

    const handleTimeNow = async () => {
        const now = new Date().toISOString();
        await updatePhoto(photo.id, { timeMode: 'now', timeValueISO: now });
        showToast('ตั้งเวลาปัจจุบันแล้ว', 'success');
    };

    const handleTimeCustom = async (iso: string) => {
        await updatePhoto(photo.id, { timeMode: 'custom', timeValueISO: iso });
    };

    const handleSaveRemark = async () => {
        const remark = remarkDraft.trim();
        if (remark === (photo.remark ?? '')) return;
        await updatePhoto(photo.id, { remark });
        showToast(remark ? 'บันทึก Remark แล้ว' : 'ล้าง Remark แล้ว', 'success');
    };

    const handleLocationNow = async () => {
        if (isLoadingGPS) return;

        setIsLoadingGPS(true);
        try {
            const pos = await getCurrentPosition();
            const shouldResolveDetails = state.settings.showAddress || state.settings.showSubdistrict || state.settings.showDistrict || state.settings.showProvince;
            const resolved = shouldResolveDetails ? await reverseGeocodeDetails(pos.lat, pos.lng) : null;

            await updatePhoto(photo.id, {
                locationLatitude: pos.lat,
                locationLongitude: pos.lng,
                locationAddress: resolved?.displayName ?? null,
                locationDetails: resolved?.details ?? null,
            });

            showToast('ตั้งตำแหน่งปัจจุบันให้รูปนี้แล้ว', 'success');
        } catch (e) {
            showToast('หาตำแหน่ง GPS ไม่ได้', 'error');
        } finally {
            setIsLoadingGPS(false);
        }
    };

    const handleOpenLocationMap = () => {
        dispatch({ type: 'SET_ACTIVE_MODAL', payload: 'map' });
    };

    const handleLocationSearch = async () => {
        if (!locationQuery.trim() || isSearchingLocation) return;

        setIsSearchingLocation(true);
        try {
            const reference = locationLat !== null && locationLng !== null
                ? { lat: locationLat, lng: locationLng }
                : null;
            const result = await resolveLocationQuery(locationQuery, reference);

            if (!result) {
                showToast('ไม่พบตำแหน่งที่ค้นหา', 'error');
                return;
            }

            await updatePhoto(photo.id, {
                locationLatitude: result.lat,
                locationLongitude: result.lng,
                locationAddress: result.displayName,
                locationDetails: result.details,
            });
            setLocationQuery('');
            showToast('ตั้งตำแหน่งจากการค้นหาแล้ว', 'success');
        } catch (e) {
            showToast('ค้นหาตำแหน่งไม่สำเร็จ', 'error');
        } finally {
            setIsSearchingLocation(false);
        }
    };

    // Snapshot the visible preview, including its current zoom/pan. This is a small
    // transient canvas; no extra decode of the original and no stored duplicate.
    function snapshotPreview():HTMLCanvasElement|null {
        if(reducedMotion())return null;
        const viewport=viewportRef.current, canvas=viewport?.querySelector<HTMLCanvasElement>('.active-preview-canvas');
        if(!viewport||!canvas||!canvas.width||!canvas.height||getComputedStyle(canvas).visibility!=='visible')return null;
        const frame=viewport.getBoundingClientRect(), rect=canvas.getBoundingClientRect();
        if(!frame.width||!frame.height||!rect.width||!rect.height)return null;
        const old=document.createElement('canvas');
        old.width=Math.max(1,Math.round(frame.width));old.height=Math.max(1,Math.round(frame.height));
        const ctx=old.getContext('2d');
        if(!ctx)return null;
        ctx.fillStyle='#000';ctx.fillRect(0,0,old.width,old.height);
        ctx.drawImage(canvas,rect.left-frame.left,rect.top-frame.top,rect.width,rect.height);
        old.className='preview-removal-outgoing';old.setAttribute('aria-hidden','true');
        return old;
    }
    // Previous first, next fallback. Never cross a group boundary on removal,
    // including confirmed downloads that automatically move a photo to trash.
    function afterRemoval(outgoing:HTMLCanvasElement|null) {
        const previous=sequence[position-1], next=sequence[position+1];
        const target=previous??next;
        const sourceGroup=membership.get(photo!.id)??null;
        const targetGroup=target?(membership.get(target)??null):null;
        // Membership, not active member count, defines the editing boundary.
        // Never skip a candidate to find another image across that boundary.
        // A lone surviving group member is still the end of that group.
        if(!target||sourceGroup!==targetGroup||(!expandedGroup&&sourceGroup!==null)){
            releaseSnapshot(outgoing);clearDownloadFlight();void requestClose(false,true);return;
        }
        removal.current={target,direction:previous?-1:1,outgoing};
        navigationPending.current=true;setTransitioning(true);setRemovalTransition(true);
        dispatch({type:'SET_PREVIEW_PHOTO_ID',payload:target});
    }
    // Animate only a confirmed save, using a small copy of the visible stamped
    // image. The original remains in storage until the flight has completed.
    async function playDownloadFlight():Promise<boolean>{
        const viewport=viewportRef.current,canvas=viewport?.querySelector<HTMLCanvasElement>('.active-preview-canvas');
        const destination=downloadButtonRef.current;
        if(reducedMotion()||document.hidden||!viewport||!canvas||!destination||!canvas.width||!canvas.height||getComputedStyle(canvas).visibility!=='visible')return false;
        const frame=viewport.getBoundingClientRect(),r=canvas.getBoundingClientRect(),target=destination.getBoundingClientRect();
        const x=Math.max(frame.left,r.left),y=Math.max(frame.top,r.top);
        const w=Math.min(frame.right,r.right)-x,h=Math.min(frame.bottom,r.bottom)-y;
        if(w<2||h<2||!target.width)return false;
        const ghost=document.createElement('canvas');
        ghost.width=Math.max(1,Math.round(w));ghost.height=Math.max(1,Math.round(h));
        const ctx=ghost.getContext('2d');
        if(!ctx||typeof ghost.animate!=='function'){releaseSnapshot(ghost);return false;}
        try{ctx.drawImage(canvas,(x-r.left)*canvas.width/r.width,(y-r.top)*canvas.height/r.height,w*canvas.width/r.width,h*canvas.height/r.height,0,0,ghost.width,ghost.height);}
        catch{releaseSnapshot(ghost);return false;}
        ghost.className='preview-download-flight';ghost.setAttribute('aria-hidden','true');
        Object.assign(ghost.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
        const dx=target.left+target.width/2-x-w/2,dy=target.top+target.height/2-y-h/2;
        const scale=Math.min(.22,34/Math.max(w,h)),duration=580;
        document.body.appendChild(ghost);
        viewport.setAttribute('data-download-flight','active');
        setSavingMotion(true);
        await new Promise<void>(resolve=>{
            let settled=false;
            const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);resolve();};
            const visibility=()=>{if(document.hidden)finish();};
            const timer=setTimeout(finish,duration+120);
            document.addEventListener('visibilitychange',visibility);
            const animations:Animation[]=[];
            downloadFlight.current={node:ghost,animations,finish};
            try{
                const movement=ghost.animate([
                    {transform:'translate3d(0,0,0) scale(1)'},
                    {transform:`translate3d(${dx}px,${dy}px,0) scale(${scale})`}
                ],{duration,easing:'cubic-bezier(.32,.12,.24,1)',fill:'forwards'});
                animations.push(movement,ghost.animate([{opacity:1,offset:0},{opacity:1,offset:.72},{opacity:0,offset:1}],{duration,easing:'linear',fill:'forwards'}));
                void movement.finished.then(finish,finish);
            }catch{finish();}
        });
        const flight=downloadFlight.current;
        if(flight){downloadFlight.current=null;flight.animations.forEach(a=>a.cancel());releaseSnapshot(flight.node);}
        return true;
    }
    const handleDownload = async () => {
        if (busy || actionLock.current || navigationPending.current || closing.current) return;
        actionLock.current=true; setIsDownloading(true);downloadSaved.current=false;
        let outgoing:HTMLCanvasElement|null=null, transitioned=false;
        try {
            const mode=await chooseDownloadMode({count:1,format:downloadFormat,autoTrash:state.settings.autoTrashAfterDownload});
            if(!mode)return;
            if (state.settings.autoTrashAfterDownload && hasUnsavedRemark() &&
                !await confirmAction({title:'Remark ยังไม่ได้บันทึก',message:'ดาวน์โหลดด้วยข้อมูลที่บันทึกไว้และย้ายภาพไปถังขยะหรือไม่?',action:'ดาวน์โหลด',kind:'warning'})) return;
            const index = state.photos.findIndex(p=>p.id===photo.id);
            const saved = await downloadOne(photo,state.settings,downloadFormat,jpegQuality,index,mode);
            if(saved.success===false){showToast('ยกเลิกการบันทึกภาพ','info');return;}
            downloadSaved.current=saved.confirmed;
            const flew=saved.confirmed?await playDownloadFlight():false;
            if(saved.confirmed&&state.settings.autoTrashAfterDownload&&!flew)outgoing=snapshotPreview();
            const moved = await finishDownload({success:true,confirmedIds:saved.confirmed?[photo.id]:[],method:saved.method},1,state.settings.autoTrashAfterDownload,trashPhotos,showToast);
            if (moved) {transitioned=true;afterRemoval(outgoing);outgoing=null;}
            else if(flew){
                // When auto-trash is off (or cleanup fails), return the same photo.
                viewportRef.current?.removeAttribute('data-download-flight');
                const track=trackRef.current;
                if(track&&!document.hidden&&!reducedMotion()){
                    const motion=track.animate([{opacity:0},{opacity:1}],{duration:180,easing:'ease-out'});
                    await Promise.race([motion.finished.catch(()=>{}),new Promise(r=>setTimeout(r,220))]);
                    motion.cancel();
                }
            }
        } catch(e) {
            log(`Download failed: ${e}`,'error'); showToast(downloadSaved.current?'บันทึกภาพแล้ว แต่การจัดการหลังดาวน์โหลดไม่สำเร็จ':'ดาวน์โหลดไม่สำเร็จ','error');
        } finally {
            releaseSnapshot(outgoing);
            if(!transitioned)clearDownloadFlight();
            setSavingMotion(false);downloadSaved.current=false;actionLock.current=false;setIsDownloading(false);
        }
    };
    const handleDelete = async () => {
        if (busy || actionLock.current || navigationPending.current || closing.current) return;
        // Lock before showing the dialog; confirmation is bound to this photo ID.
        const id=photo.id;
        actionLock.current=true; setIsDeleting(true);
        let outgoing:HTMLCanvasElement|null=null;
        try {
            const accepted=await confirmAction({
                title:`ย้ายรูปที่ ${position+1} ไปถังขยะ?`,
                message:'คุณกำลังลบภาพด้วยตนเอง ภาพนี้จะถูกนำออกจากคลัง แต่สามารถกู้คืนได้จากถังขยะ'+(hasUnsavedRemark()?' ข้อความ Remark ที่ยังไม่บันทึกจะไม่ถูกเก็บไว้':''),
                action:'ย้ายไปถังขยะ',kind:'trash',danger:true
            });
            if(!accepted)return;
            outgoing=snapshotPreview();
            if (await trashPhotos([id])) {
                afterRemoval(outgoing);outgoing=null;
                showToast('ย้ายรูปไปยังถังขยะแล้ว','info');
            }
        } catch {showToast('ย้ายรูปไปยังถังขยะไม่สำเร็จ','error');}
        finally {releaseSnapshot(outgoing);actionLock.current=false;setIsDeleting(false);}
    };

    const ownLocation=photo.locationLatitude!==undefined||photo.locationLongitude!==undefined;
    const locationLat = ownLocation?photo.locationLatitude??null:state.settings.latitude;
    const locationLng = ownLocation?photo.locationLongitude??null:state.settings.longitude;
    const locationAddress = ownLocation ? photo.locationAddress ?? null : state.settings.cachedAddress;
    const locationSource = photo.locationLatitude !== undefined ? 'ตำแหน่งเฉพาะรูป' : 'ใช้ค่าจาก Settings';

    const outputW = state.settings.outputMode === 'original' ? photo.width : state.settings.presetSize.w;
    const outputH = state.settings.outputMode === 'original' ? photo.height : state.settings.presetSize.h;
    let lineCount = 2;
    if (state.settings.locationEnabled) {
        if (state.settings.showLatLng && locationLat !== null) lineCount++;
        if (state.settings.showAddress && locationAddress) lineCount++;
    }
    if (state.settings.showRemark && photo.remark?.trim()) lineCount++;
    const previewInfo = `Preview: ${outputW}×${outputH} • Overlay ${lineCount} บรรทัด`;
    const nearby = (entryReady?[-1,0,1]:[0]).flatMap(relative => {
        const id=sequence[position+relative];
        const item=photoById.get(id)??(id===photo.id?photo:undefined);
        const block=expandedGroup?currentGroup:blocks.find(b=>blockCover(b)===id);
        return item ? [{ item, relative, group:block?.items }] : [];
    });

    // Animate actual card layers directly; only transform/opacity change during
    // group motion. No per-frame React renders or inherited CSS recalculation.
    function groupLayers(){
        const slide=viewportRef.current?.querySelector<HTMLElement>('.preview-slide[data-relative="0"]');
        return slide?Array.from(slide.querySelectorAll<HTMLElement>('.preview-stack-front,.preview-stack-rear')):[];
    }
    function groupPose(node:HTMLElement,p:number):Keyframe{
        const index=Number(node.dataset.stackIndex??0);
        if(!index)return {transform:'translate3d('+(-9*(1-p))+'px,'+(7*(1-p))+'px,0) scale('+(.82+.18*p)+')',opacity:1};
        const distance=(viewportRef.current?.clientWidth??320)*.68;
        const x=12*index+(index===1?distance:-distance)*p;
        return {transform:'translate3d('+x+'px,'+(-8*index-14*p)+'px,0) scale('+(.82-.05*p)+') rotate('+((index===1?2:4)*(1-p))+'deg)',opacity:Math.min(1,(1-p)*2.4)};
    }
    function paintGroup(node:HTMLElement,p:number){
        const pose=groupPose(node,p);
        node.style.transform=String(pose.transform);
        node.style.opacity=String(pose.opacity);
    }
    function resetGroupMotion(){
        groupMotionToken.current++;
        groupMotion.current.forEach(a=>a.cancel());groupMotion.current=[];
        groupReveal.current=null;
        viewportRef.current?.querySelectorAll<HTMLElement>('.preview-stack-front,.preview-stack-rear').forEach(el=>{el.style.removeProperty('transform');el.style.removeProperty('opacity');});
    }
    function interruptGroupMotion(){
        if(!groupMotion.current.length)return;
        const layers=groupLayers(), front=layers.find(el=>el.classList.contains('preview-stack-front'));
        if(front){
            const matrix=new DOMMatrixReadOnly(getComputedStyle(front).transform);
            groupReveal.current=Math.max(0,Math.min(1,(matrix.a-.82)/.18));
        }
        groupMotionToken.current++;
        groupMotion.current.forEach(a=>a.cancel());groupMotion.current=[];
        layers.forEach(el=>paintGroup(el,groupReveal.current??(expandedGroup?1:0)));
    }
    function setGroupReveal(value:number){
        groupReveal.current=Math.max(0,Math.min(1,value));
        groupLayers().forEach(node=>paintGroup(node,groupReveal.current!));
    }
    function animateGroupReveal(target:number,complete:()=>void=()=>{}){
        interruptGroupMotion();
        const start=groupReveal.current??(expandedGroup?1:0);
        const layers=groupLayers();
        if(reducedMotion()||!layers.length||Math.abs(target-start)<.001){setGroupReveal(target);complete();return;}
        const token=++groupMotionToken.current;
        const duration=Math.round(220+Math.abs(target-start)*130);
        prioritizePreviewMotion(duration+50);
        groupMotion.current=layers.map(node=>node.animate([groupPose(node,start),groupPose(node,target)],{duration,easing:'cubic-bezier(.18,.78,.20,1)',fill:'both'}));
        const finish=()=>{
            if(token!==groupMotionToken.current)return;
            setGroupReveal(target);groupMotion.current.forEach(a=>a.cancel());groupMotion.current=[];
            complete();
        };
        void Promise.all(groupMotion.current.map(a=>a.finished)).then(finish).catch(()=>{});
    }
    function restoreGroupReveal(){if(groupReveal.current!==null)animateGroupReveal(expandedGroup?1:0);}

    function drawerMaximum(){
        const available=(viewportRef.current?.clientHeight??0)+(drawerRef.current?.clientHeight??0);
        return Math.max(0,Math.min(available*.70,available-Math.max(available*.20,document.documentElement.clientHeight*.11)));
    }
    function drawerPoints():DrawerPoint[]{
        const points:DrawerPoint[]=[{key:'closed',height:0,top:0}];
        const controls=drawerRef.current?.querySelector<HTMLElement>('.preview-controls');
        if(!controls)return points;
        const origin=controls.getBoundingClientRect().top-controls.scrollTop;
        for(const section of controls.querySelectorAll<HTMLElement>('[data-drawer-section]')){
            const key=section.dataset.drawerSection as DrawerSnap;
            const box=section.getBoundingClientRect(),top=box.top-origin;
            points.push({key,height:Math.max(points[points.length-1].height+1,Math.ceil(box.bottom-origin+8)),top});
        }
        return points;
    }
    function scrollToSnap(point:DrawerPoint){
        const controls=drawerRef.current?.querySelector<HTMLElement>('.preview-controls');
        if(controls)controls.scrollTop=Math.max(0,Math.min(point.top,point.height-controls.clientHeight));
    }
    function markDrawerMoving(value:boolean){
        drawerMovingRef.current=value;setDrawerMoving(value);
    }
    function drawerHeight(height:number){
        const el=drawerRef.current;
        if(el)el.style.height=height+'px';
    }
    function stopDrawerMotion(){
        const el=drawerRef.current;
        if(!el||!drawerMotion.current)return;
        const height=el.getBoundingClientRect().height;
        drawerToken.current++;drawerMotion.current.cancel();drawerMotion.current=null;drawerHeight(height);
    }
    function settleDrawer(requested:DrawerSnap,persist=true,haptic=true):Promise<void>{
        const el=drawerRef.current;
        if(!el)return Promise.resolve();
        const points=drawerPoints(),level=resolveDrawerSnap(requested,points.map(p=>p.key));
        const point=points.find(p=>p.key===level)!;
        const open=level!=='closed';
        stopDrawerMotion();
        const start=el.getBoundingClientRect().height,target=Math.min(point.height,drawerMaximum());
        const previous=drawerLevelRef.current,token=++drawerToken.current;
        markDrawerMoving(true);
        if(transformRef.current.zoom>1.001)applyTransform(1,0,0);
        const done=()=>{
            if(token!==drawerToken.current)return;
            drawerHeight(target);drawerMotion.current?.cancel();drawerMotion.current=null;
            scrollToSnap(point);
            drawerLevelRef.current=level;setDrawerLevel(level);setSettingsOpen(open);markDrawerMoving(false);
            if(persist){preferredDrawer.current=level;try{localStorage.setItem('timestamp-preview-drawer-snap-v1',level);}catch{}}
            if(haptic&&previous!==level)vibrateForDrawerSnap();
        };
        if(reducedMotion()||Math.abs(target-start)<1){done();return Promise.resolve();}
        const duration=Math.round(160+Math.min(140,Math.abs(target-start)*.48));
        prioritizePreviewMotion(duration+60);
        const motion=el.animate([{height:start+'px'},{height:target+'px'}],{duration,easing:'cubic-bezier(.18,.78,.20,1)',fill:'both'});
        drawerMotion.current=motion;
        return motion.finished.then(done,()=>{});
    }
    function stepDrawer(direction:1|-1){
        if(!drawerMounted||busy||transitioning||actionLock.current||navigationPending.current||closing.current)return;
        const levels=drawerPoints().map(p=>p.key),index=levels.indexOf(drawerLevelRef.current);
        const next=Math.max(0,Math.min(levels.length-1,index+direction));
        if(next!==index)void settleDrawer(levels[next]);
    }
    function tapDrawer(){
        const levels=drawerPoints().map(p=>p.key),index=levels.indexOf(drawerLevelRef.current);
        if(index<=0)drawerTapDirection.current=1;
        else if(index>=levels.length-1)drawerTapDirection.current=-1;
        stepDrawer(drawerTapDirection.current);
    }
    function drawerStart(e:React.PointerEvent<HTMLButtonElement>){
        if(e.button!==0||!drawerMounted||busy||transitioning||actionLock.current||navigationPending.current||closing.current||drawerPointer.current)return;
        stopDrawerMotion();
        const points=drawerPoints(),max=drawerMaximum();
        const level=resolveDrawerSnap(drawerLevelRef.current,points.map(p=>p.key));
        const origin=points.find(p=>p.key===level)!.height;
        drawerPointer.current={id:e.pointerId,y:e.clientY,origin,max,points,level,moved:false,lastTick:-Infinity};
        e.currentTarget.setPointerCapture(e.pointerId);
    }
    function drawerMove(e:React.PointerEvent<HTMLButtonElement>){
        const d=drawerPointer.current;if(!d||d.id!==e.pointerId)return;
        const dy=e.clientY-d.y;
        if(Math.abs(dy)>6&&!d.moved){d.moved=true;markDrawerMoving(true);if(transformRef.current.zoom>1.001)applyTransform(1,0,0);}
        if(!d.moved)return;
        const height=Math.max(0,Math.min(d.points[d.points.length-1].height,d.origin-dy));
        prioritizePreviewMotion();drawerHeight(Math.min(d.max,height));
        const controls=drawerRef.current?.querySelector<HTMLElement>('.preview-controls');
        if(controls)controls.scrollTop=Math.max(0,height-d.max);
        const next=nearestDrawerSnap(d.points,height,d.level,5);
        if(next!==d.level){
            d.level=next;
            const now=performance.now();
            if(now-d.lastTick>=45){d.lastTick=now;vibrateForDrawerSnap();}
        }
    }
    function drawerEnd(e:React.PointerEvent<HTMLButtonElement>){
        const d=drawerPointer.current;if(!d||d.id!==e.pointerId)return;
        drawerPointer.current=null;
        if(e.type!=='pointerup'){void settleDrawer(drawerLevelRef.current,false,false);return;}
        if(!d.moved){tapDrawer();return;}
        const height=Math.max(0,Math.min(d.points[d.points.length-1].height,d.origin-(e.clientY-d.y)));
        const next=nearestDrawerSnap(d.points,height,d.level,5);
        if(next!==d.level&&performance.now()-d.lastTick>=45)vibrateForDrawerSnap();
        void settleDrawer(next,true,false);
    }
    async function togglePreviewGroup(open:boolean){
        const group=currentGroup;
        if(!group?.groupId||(!expandedGroup&&group.items.length<2)||busy||actionLock.current||navigationPending.current||closing.current){restoreGroupReveal();return;}
        if(!open&&hasUnsavedRemark()){
            restoreGroupReveal();actionLock.current=true;
            const accepted=await confirmAction({title:'Remark ยังไม่ได้บันทึก',message:'ต้องการหุบกลุ่มโดยไม่บันทึกข้อความหรือไม่?',action:'หุบกลุ่ม',kind:'warning'});
            actionLock.current=false;if(!accepted)return;
            setRemarkDraft(photo?.remark??'');
        }
        if(transformRef.current.zoom>1.001)applyTransform(1,0,0);
        navigationPending.current=true;setTransitioning(true);
        if(!open&&settingsOpen)await settleDrawer('closed',false,false);
        // Keep the viewed member as this group's cover for the current preview
        // session. This makes the same image travel continuously into the stack.
        if(!open)covers.current.set(group.groupId,photo!.id);
        animateGroupReveal(open?1:0,()=>{
            dispatch({type:'SET_PREVIEW_GROUP_ID',payload:open?group.groupId:null});
        });
    }
    function cancelMotion() {
        if (motionRef.current) { motionRef.current.cancel(); motionRef.current = null; }
    }
    function animateOffset(target: number, duration: number, complete: () => void) {
        cancelMotion();
        const track = trackRef.current;
        if (!track || window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof track.animate !== 'function') {
            setOffset(target); complete(); return;
        }
        prioritizePreviewMotion(duration+40);
        const motion = track.animate([
            { transform: `translate3d(${offsetRef.current}px,0,0)` },
            { transform: `translate3d(${target}px,0,0)` }
        ], { duration, easing: 'cubic-bezier(0.22, 0.8, 0.25, 1)', fill: 'forwards' });
        motionRef.current = motion;
        void motion.finished.then(() => {
            if (motionRef.current !== motion) return;
            setOffset(target); motion.cancel(); motionRef.current = null; complete();
        }).catch(() => {});
    }
    const snapBack = () => {
        if (offsetRef.current === 0) return;
        animateOffset(0, 160, () => {});
    };
    const navigatePhoto = async (delta: number, speed = 0) => {
        const id = sequence[position + delta], width = viewportRef.current?.clientWidth ?? 0;
        if (!id || busy || actionLock.current || closing.current || position < 0 || navigationPending.current || !width) { if (!navigationPending.current) snapBack(); return; }
        if (hasUnsavedRemark()) {
            snapBack(); actionLock.current=true;
            const accepted=await confirmAction({title:'Remark ยังไม่ได้บันทึก',message:'ต้องการเปลี่ยนรูปโดยไม่บันทึกข้อความที่แก้ไขหรือไม่?',action:'เปลี่ยนรูป',kind:'warning'});
            actionLock.current=false;
            if(!accepted)return;
        }
        navigationPending.current = true; setTransitioning(true);
        if(settingsOpen&&!expandedGroup&&blocks.some(b=>blockCover(b)===id&&b.items.length>1))await settleDrawer('closed',false,false);
        // A quick flick settles sooner; buttons share the same directional transition.
        const distance = Math.abs(-delta * width - offsetRef.current);
        const duration = Math.max(140, Math.min(270, distance / Math.max(.9, Math.abs(speed)) ));
        animateOffset(-delta * width, duration, () => dispatch({ type: 'SET_PREVIEW_PHOTO_ID', payload: id }));
    };

    const boundedTransform = (nextZoom: number, x: number, y: number) => {
        const viewport = viewportRef.current, canvas = viewport?.querySelector<HTMLCanvasElement>('.active-preview-canvas');
        if (!canvas || !viewport) return {zoom:1,x:0,y:0};
        const z = Math.max(1,Math.min(4,nextZoom));
        const maxX = Math.max(0, (canvas.offsetWidth * z - viewport.clientWidth) / 2);
        const maxY = Math.max(0, (canvas.offsetHeight * z - viewport.clientHeight) / 2);
        return { zoom:z, x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
    };
    const transformCSS = (t:{zoom:number;x:number;y:number}) => `translate3d(${t.x}px,${t.y}px,0) scale(${t.zoom})`;
    const applyTransform = (nextZoom: number, x: number, y: number) => {
        const bounded = boundedTransform(nextZoom,x,y);
        transformRef.current = bounded;
        const canvas = viewportRef.current?.querySelector<HTMLCanvasElement>('.active-preview-canvas');
        if (canvas) canvas.style.transform = transformCSS(bounded);
        const nextZoomed=bounded.zoom>1.001;
        if(zoomedRef.current!==nextZoomed){zoomedRef.current=nextZoomed;setZoomed(nextZoomed);}
    };
    function animateTransform(z:number,x:number,y:number,duration=210) {
        zoomMotion.current?.cancel(); zoomMotion.current = null;
        const canvas = viewportRef.current?.querySelector<HTMLCanvasElement>('.active-preview-canvas');
        const start = {...transformRef.current}, end = boundedTransform(z,x,y);
        applyTransform(end.zoom,end.x,end.y);
        if (!canvas || reducedMotion()) return;
        prioritizePreviewMotion(duration+40);
        const motion = canvas.animate([{transform:transformCSS(start)},{transform:transformCSS(end)}],{duration,easing:'cubic-bezier(.18,.75,.25,1)'});
        zoomMotion.current = motion;
        void motion.finished.then(()=>{if(zoomMotion.current===motion)zoomMotion.current=null;}).catch(()=>{});
    }
    function interruptZoom() {
        const canvas = viewportRef.current?.querySelector<HTMLCanvasElement>('.active-preview-canvas');
        if (!canvas || !zoomMotion.current) return;
        const matrix = new DOMMatrixReadOnly(getComputedStyle(canvas).transform);
        zoomMotion.current.cancel(); zoomMotion.current = null;
        applyTransform(matrix.a,matrix.m41,matrix.m42);
    }
    function doubleTap(x:number,y:number) {
        if (busy || navigationPending.current || closing.current) return;
        const viewport = viewportRef.current;
        if (!viewport) return;
        const t = transformRef.current;
        if (t.zoom > 1.01) { animateTransform(1,0,0); return; }
        const b = viewport.getBoundingClientRect(), z = 2.5;
        const dx=x-b.left-b.width/2,dy=y-b.top-b.height/2;
        animateTransform(z,dx-(dx-t.x)*z/t.zoom,dy-(dy-t.y)*z/t.zoom);
    }
    const resetGesture = () => {
        const points = [...pointersRef.current.values()];
        const t = transformRef.current;
        const g = gestureRef.current;
        g.startPanX = t.x; g.startPanY = t.y; g.startZoom = t.zoom;
        if (points.length === 1) { g.startX = points[0].x; g.startY = points[0].y; }
        if (points.length >= 2) {
            g.startDistance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
            g.centerX = (points[0].x + points[1].x) / 2;
            g.centerY = (points[0].y + points[1].y) / 2;
        }
    };
    const updateGesture = () => {
        const points = [...pointersRef.current.values()], g = gestureRef.current;
        if (points.length === 1 && transformRef.current.zoom > 1) {
            applyTransform(g.startZoom, g.startPanX + points[0].x - g.startX, g.startPanY + points[0].y - g.startY);
        } else if (points.length >= 2) {
            const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
            const z = Math.min(4, Math.max(1, g.startZoom * distance / Math.max(1, g.startDistance)));
            const bounds = viewportRef.current?.getBoundingClientRect();
            if (!bounds) return;
            const cx = bounds.left + bounds.width / 2, cy = bounds.top + bounds.height / 2;
            const ratio = z / g.startZoom;
            applyTransform(z, (points[0].x + points[1].x) / 2 - cx - (g.centerX - cx - g.startPanX) * ratio,
                (points[0].y + points[1].y) / 2 - cy - (g.centerY - cy - g.startPanY) * ratio);
        }
    };
    const startGesture = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || grip.current || busy || actionLock.current || closing.current || navigationPending.current || pointersRef.current.size >= 2 || (collapsedGroup&&pointersRef.current.size>0)) return;
        interruptGroupMotion();
        interruptZoom();
        dismissMotion.current?.cancel(); backdropMotion.current?.cancel(); setDismiss(0);
        if (pointersRef.current.size === 0) {
            tapStart.current = {x:event.clientX,y:event.clientY,time:performance.now()};
            panVelocity.current = {x:0,y:0,lastX:event.clientX,lastY:event.clientY,time:performance.now()};
        } else { tapStart.current = null; lastTap.current = null; }
        // A new touch may interrupt a returning short swipe without a jump.
        if (motionRef.current && trackRef.current) {
            const matrix = new DOMMatrixReadOnly(getComputedStyle(trackRef.current).transform);
            cancelMotion(); setOffset(matrix.m41);
        }
        if (pointersRef.current.size === 0 && transformRef.current.zoom <= 1.001) {
            swipeRef.current = { id: event.pointerId, x: event.clientX - offsetRef.current, y: event.clientY, axis: null, lastX: event.clientX, lastTime: performance.now(), speed: 0 };
        } else {
            swipeRef.current = null; cancelMotion(); setOffset(0);
        }
        gestureWidth.current=viewportRef.current?.clientWidth??1;
        prioritizePreviewMotion();
        event.currentTarget.setPointerCapture(event.pointerId);
        pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        resetGesture();
    };
    const moveGesture = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!pointersRef.current.has(event.pointerId) || navigationPending.current) return;
        prioritizePreviewMotion();
        pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const swipe = swipeRef.current;
        if (swipe?.id === event.pointerId && pointersRef.current.size === 1) {
            const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
            if (!swipe.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 8)
                swipe.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
            if (swipe.axis === 'y') {
                if(collapsedGroup)setGroupReveal(Math.max(0,-dy)/110);
                else if(expandedGroup)setGroupReveal(1-Math.max(0,dy)/110);
                else setDismiss(Math.max(0,dy)*.85);
                if (Math.abs(dy)>10) lastTap.current=null;
            }
            if (swipe.axis === 'x') {
                const now = performance.now(), dt = Math.max(1, now - swipe.lastTime);
                swipe.speed = swipe.speed * .25 + (event.clientX - swipe.lastX) / dt * .75;
                swipe.lastTime = now; swipe.lastX = event.clientX;
                const width = gestureWidth.current;
                const atEdge = dx > 0 ? position <= 0 : position >= sequence.length - 1;
                setOffset(atEdge ? Math.sign(dx) * Math.min(38, Math.abs(dx) * .18) : Math.max(-width, Math.min(width, dx)));
            }
            return;
        }
        if (pointersRef.current.size === 1 && transformRef.current.zoom > 1.001) {
            const v=panVelocity.current, now=performance.now(), dt=Math.max(1,now-v.time);
            v.x=v.x*.3+(event.clientX-v.lastX)/dt*.7; v.y=v.y*.3+(event.clientY-v.lastY)/dt*.7;
            v.lastX=event.clientX; v.lastY=event.clientY; v.time=now;
        }
        updateGesture();
    };
    const endGesture = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!pointersRef.current.has(event.pointerId)) return;
        const swipe = swipeRef.current;
        if (swipe?.id === event.pointerId) {
            swipeRef.current = null;
            const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
            const speed = performance.now() - swipe.lastTime < 100 ? swipe.speed : 0;
            const width = viewportRef.current?.clientWidth ?? 320;
            const threshold = Math.min(82, width * .22);
            const flick = Math.abs(dx) >= 28 && Math.abs(speed) > .55 && Math.sign(speed) === Math.sign(dx);
            if (event.type === 'pointerup' && swipe.axis === 'x' && pointersRef.current.size === 1
                && transformRef.current.zoom <= 1.001 && Math.abs(dx) > Math.abs(dy) * 1.25 && (Math.abs(dx) >= threshold || flick))
                navigatePhoto(dx < 0 ? 1 : -1, speed);
            else if (event.type === 'pointerup' && swipe.axis === 'y' && Math.abs(dy) >= Math.min(95,(viewportRef.current?.clientHeight ?? 300)*.32) && Math.abs(dy) > Math.abs(dx)*1.35){
                if(collapsedGroup&&dy<0)void togglePreviewGroup(true);
                else if(expandedGroup&&dy>0)void togglePreviewGroup(false);
                else if(dy>0)void requestClose(true);
                else restoreGroupReveal();
            }else { snapBack(); restoreDismiss(); restoreGroupReveal(); }
        }
        const only = pointersRef.current.size === 1;
        const tap = tapStart.current;
        if (only && event.type === 'pointerup' && tap && performance.now()-tap.time < 280 && Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<10 && !closing.current && !navigationPending.current) {
            const previous=lastTap.current, now=performance.now();
            if(collapsedGroup){lastTap.current=null;void togglePreviewGroup(true);}
            else if(previous && now-previous.time<320 && Math.hypot(event.clientX-previous.x,event.clientY-previous.y)<32) {
                lastTap.current=null; doubleTap(event.clientX,event.clientY);
            } else lastTap.current={x:event.clientX,y:event.clientY,time:now};
        } else if (only) {
            lastTap.current=null;
            const v=panVelocity.current,t=transformRef.current;
            if(event.type==='pointerup' && !swipe && t.zoom>1.001 && performance.now()-v.time<100 && Math.hypot(v.x,v.y)>.15) {
                animateTransform(t.zoom,t.x+Math.max(-180,Math.min(180,v.x*110)),t.y+Math.max(-180,Math.min(180,v.y*110)),240);
            }
        }
        pointersRef.current.delete(event.pointerId);
        if (!pointersRef.current.size) tapStart.current=null;
        else if (pointersRef.current.size === 1) {
            const point = [...pointersRef.current.values()][0];
            panVelocity.current={x:0,y:0,lastX:point.x,lastY:point.y,time:performance.now()};
        }
        resetGesture();
    };

    return (
        <div ref={backdropRef} className={`modal-backdrop preview-modal ${closingView ? "preview-closing" : ""}`} onClick={() => requestClose()}>
            <div ref={shadeRef} className="preview-scrim" aria-hidden="true"/>
            <div ref={modalRef} data-entry-ready={entryReady?'true':'false'} className="modal-content preview-sheet" role="dialog" aria-modal="true" aria-labelledby="preview-sheet-title" onClick={(e) => e.stopPropagation()}>
                <div className="preview-sheet-grip" aria-hidden="true" onPointerDown={gripStart} onPointerMove={gripMove} onPointerUp={gripEnd} onPointerCancel={gripEnd} onLostPointerCapture={gripEnd}><span/></div>
                <div className="modal-header">
                    <h2 id="preview-sheet-title">{collapsedGroup?'กลุ่ม · '+currentGroup!.items.length+' รูป':'รูปที่ '+(position+1)+' / '+sequence.length}</h2>
                    {expandedGroup&&<button type="button" className="preview-group-collapse" disabled={busy||transitioning} onClick={()=>void togglePreviewGroup(false)}><ChevronDown size={16}/><span>หุบกลุ่ม</span></button>}
                    <button className="icon-btn" aria-label="ปิดตัวอย่างภาพ" disabled={busy || transitioning} onClick={() => requestClose()}><X className="ui-icon" aria-hidden="true" /></button>
                </div>

                <div className="preview-canvas-container" data-removal-transition={removalTransition ? "active" : undefined} ref={viewportRef}
                    onPointerDown={startGesture}
                    onPointerMove={moveGesture}
                    onPointerUp={endGesture} onPointerCancel={endGesture} onLostPointerCapture={endGesture}
                    >
                    <div className="preview-track" ref={trackRef}>
                        {nearby.map(({ item, relative,group }) => <PreviewSlide key={item.id} photo={item} settings={state.settings} relative={relative} group={group} expanded={!!expandedGroup} allowRender={entryReady} />)}
                    </div>
                </div>

                <div className="preview-navigation">
                    <button type="button" className="preview-step" aria-label="รูปก่อนหน้า" disabled={position <= 0 || busy || transitioning} onClick={() => navigatePhoto(-1)}><ChevronLeft className="ui-icon" aria-hidden="true" /></button>
                    <div className="preview-info">{collapsedGroup?<><Layers size={14}/> {currentGroup!.items.length} รูป<small>ปัดขึ้นหรือแตะเพื่อขยาย</small></>:previewInfo}{!collapsedGroup&&sequence.length > 1 && <small>{position + 1} / {sequence.length} · {zoomed ? 'แตะสองครั้งเพื่อคืนขนาด' : 'ปัดซ้าย–ขวา · แตะสองครั้งเพื่อซูม'}</small>}</div>
                    <button type="button" className="preview-step" aria-label="รูปถัดไป" disabled={position < 0 || position >= sequence.length - 1 || busy || transitioning} onClick={() => navigatePhoto(1)}><ChevronRight className="ui-icon" aria-hidden="true" /></button>
                </div>

                {collapsedGroup?<div className="preview-group-summary">
                    <button className="btn btn-primary" disabled={busy||transitioning} onClick={()=>void togglePreviewGroup(true)}><ChevronUp size={18}/> ขยายกลุ่ม</button>
                    <small>ปัดซ้าย–ขวาเพื่อดูรูปหรือกลุ่มถัดไป</small>
                </div>:<>
                <div className="preview-settings-bar">
                    <button type="button" className="preview-settings-step" aria-label="ลดระดับตั้งค่าภาพ" disabled={!drawerMounted||drawerIndex===0||busy||transitioning} onClick={()=>stepDrawer(-1)}><ChevronDown size={20}/></button>
                    <button type="button" className="preview-settings-grip" aria-expanded={settingsOpen} aria-controls="preview-photo-settings" disabled={!drawerMounted||transitioning||isDownloading||isDeleting}
                        onPointerDown={drawerStart} onPointerMove={drawerMove} onPointerUp={drawerEnd} onPointerCancel={drawerEnd} onLostPointerCapture={drawerEnd}
                        onClick={e=>{if(e.detail===0)tapDrawer();}}>
                        <span className="preview-settings-handle"/><span className="preview-settings-label">{drawerIndex===drawerLevels.length-1?<ChevronDown size={17}/>:<ChevronUp size={17}/>} ตั้งค่าภาพ <small>{drawerIndex}/{drawerLevels.length-1}</small></span>
                    </button>
                    <button type="button" className="preview-settings-step" aria-label="เพิ่มระดับตั้งค่าภาพ" disabled={!drawerMounted||drawerIndex===drawerLevels.length-1||busy||transitioning} onClick={()=>stepDrawer(1)}><ChevronUp size={20}/></button>
                </div>
                <div id="preview-photo-settings" className="preview-settings-drawer" data-snap={drawerLevel} data-open={settingsOpen?'true':'false'} data-moving={drawerMoving?'true':'false'} ref={drawerRef} aria-hidden={!settingsOpen}>
                {drawerMounted&&<div className="preview-controls" style={{ pointerEvents: transitioning || busy || !settingsOpen ? 'none' : undefined }}>
                    {/* Time settings for this photo */}
                    <div className="preview-section" data-drawer-section="time">
                        <h4>เวลาสำหรับรูปนี้</h4>
                        <div className="preview-time-buttons">
                            <button
                                className={`btn btn-sm ${photo.timeMode === 'now' ? 'btn-primary' : 'btn-secondary'}`}
                                onClick={handleTimeNow}
                            >
                                <Timer className="ui-icon" aria-hidden="true" /> ใช้เวลาปัจจุบัน
                            </button>
                            <DateTimeWheelPicker
                                key={photo.id}
                                value={photo.timeValueISO}
                                onChange={handleTimeCustom}
                            />
                        </div>
                    </div>

                    {state.settings.showRemark && (
                        <div className="preview-section remark-editor" data-drawer-section="remark">
                            <h4>Remark สำหรับรูปนี้</h4>
                            <textarea
                                value={remarkDraft}
                                onChange={(event) => setRemarkDraft(event.target.value)}
                                placeholder="เพิ่ม Remark สำหรับรูปนี้"
                                rows={3}
                            />
                            <div className="preview-time-buttons">
                                <button className="btn btn-sm btn-secondary" onClick={handleSaveRemark}>
                                    บันทึก Remark
                                </button>
                            </div>
                        </div>
                    )}

                    {state.settings.locationEnabled && (
                        <div className="preview-section" data-drawer-section="location">
                            <h4>ตำแหน่งสำหรับรูปนี้</h4>
                            <div className="preview-time-buttons">
                                <button
                                    className="btn btn-sm btn-secondary"
                                    onClick={handleLocationNow}
                                    disabled={isLoadingGPS}
                                >
                                    {isLoadingGPS ? <><LoaderCircle className="ui-icon spinning" aria-hidden="true" /> กำลังหา GPS...</> : <><LocateFixed className="ui-icon" aria-hidden="true" /> ใช้ตำแหน่งปัจจุบัน</>}
                                </button>
                                <button
                                    className="btn btn-sm btn-secondary"
                                    onClick={handleOpenLocationMap}
                                >
                                    <Map className="ui-icon" aria-hidden="true" /> เลือกตำแหน่ง
                                </button>
                            </div>
                            <div className="preview-time-buttons" style={{ marginTop: 8 }}>
                                <input
                                    type="text"
                                    value={locationQuery}
                                    onChange={(e) => setLocationQuery(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && handleLocationSearch()}
                                    placeholder="ค้นหาที่อยู่ / 13.8578990, 100.5380720 / VG5Q+564 ... / 13°51'28.4&quot;N 100°32'17.1&quot;E"
                                    style={{ flex: 1, minWidth: 0 }}
                                />
                                <button
                                    className="btn btn-sm btn-primary"
                                    onClick={handleLocationSearch}
                                    disabled={!locationQuery.trim() || isSearchingLocation}
                                >
                                    {isSearchingLocation ? <LoaderCircle className="ui-icon spinning" aria-hidden="true" /> : <Search className="ui-icon" aria-hidden="true" />} ค้นหา
                                </button>
                            </div>
                            <p className="settings-note">
                                {locationLat !== null && locationLng !== null
                                    ? `${locationSource}: ${locationLat.toFixed(6)}, ${locationLng.toFixed(6)}`
                                    : 'ยังไม่ได้ระบุตำแหน่ง'}
                            </p>
                            {locationAddress && (
                                <p className="settings-note" style={{ color: 'var(--accent)' }}>
                                    <MapPin className="ui-icon" aria-hidden="true" /> {locationAddress}
                                </p>
                            )}
                        </div>
                    )}

                    {/* Download format */}
                    <div className="preview-section" data-drawer-section="format">
                        <h4>รูปแบบไฟล์</h4>
                        <div className="preview-format-row">
                            <select
                                value={downloadFormat}
                                onChange={(e) => setDownloadFormat(e.target.value as DownloadFormat)}
                            >
                                <option value="jpeg">JPEG</option>
                                <option value="png">PNG</option>
                            </select>

                            {downloadFormat === 'jpeg' && (
                                <>
                                    <label>คุณภาพ:</label>
                                    <input
                                        type="range"
                                        min="0.7"
                                        max="1"
                                        step="0.01"
                                        value={jpegQuality}
                                        onChange={(e) => setJpegQuality(parseFloat(e.target.value))}
                                        style={{ width: 100 }}
                                    />
                                    <span>{Math.round(jpegQuality * 100)}%</span>
                                </>
                            )}
                        </div>
                    </div>
                </div>}

                </div>
                <div className="preview-actions" style={{ pointerEvents: transitioning || busy ? 'none' : undefined }}>
                    <button
                        ref={downloadButtonRef}
                        className="btn btn-primary"
                        onClick={handleDownload}
                        disabled={busy || transitioning}
                    >
                        {savingMotion ? <><Download className="ui-icon" aria-hidden="true" /> บันทึกภาพแล้ว</> : isDownloading ? <><span className="loading-spinner" /> กำลังดาวน์โหลด...</> : <><Download className="ui-icon" aria-hidden="true" /> ดาวน์โหลด</>}
                    </button>
                    <button className="btn btn-danger" disabled={busy || transitioning} onClick={handleDelete}>
                        <Trash2 className="ui-icon" aria-hidden="true" /> ลบรูปนี้
                    </button>
                </div>
                </>}
            </div>
        </div>
    );
}
