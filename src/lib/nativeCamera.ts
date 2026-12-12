import { Capacitor, registerPlugin } from '@capacitor/core';
import type { CameraFacing, CameraInput, Settings } from '../types';
import { currentCameraInventory, equivalentFocalLength, lensLabel } from './cameraCapabilities';

export type HandBounds={left:number;top:number;right:number;bottom:number;width:number;height:number};
export type GestureStatus={state:'ready'|'detecting'|'confirming'|'confirmed'|'error';gesture:string;score:number;elapsedMs:number;hands?:number;handId?:number;progress?:number;bounds?:HandBounds};
interface NativeCameraBridge {
    list():Promise<{ids:string[]}>;
    snapshot():Promise<{dataUrl:string}>;
    focus(options:{x:number;y:number}):Promise<{focused:boolean}>;
    start(options:{id:string;zoom:number;gesture?:boolean}):Promise<{width:number;height:number;hasTorch:boolean;gestureAvailable?:boolean;zoomMax?:number;exposureMin?:number;exposureMax?:number;exposureStep?:number;exposureIndex?:number}>;
    setExposure(options:{index:number}):Promise<{index:number}>;
    stop():Promise<void>;
    layout(options:{x:number;y:number;width:number;height:number;visible:boolean;coordinateSpace?:'css'}):Promise<void>;
    setZoom(options:{zoom:number}):Promise<void>;
    setTorch(options:{on:boolean}):Promise<void>;
    capture(options:{aspect:number;mirror:boolean;instant:boolean}):Promise<{path:string;width:number;height:number;snapshotMs?:number;sensorOffsetMs?:number}>;
    release(options:{path:string}):Promise<void>;
    finishGestureCycle():Promise<void>;
    setGestureActive(options:{active:boolean;confidencePercent?:number;holdMs?:number}):Promise<{active:boolean;confidencePercent?:number;holdMs?:number}>;
    addListener(event:'gestureStatus',listener:(event:GestureStatus)=>void):Promise<{remove():Promise<void>}>;
    addListener(event:'cameraError',listener:(event:{message:string})=>void):Promise<{remove():Promise<void>}>;
}
export const nativeCamera=registerPlugin<NativeCameraBridge>('NativeCamera');
export const nativeEnabled=(settings:Settings)=>Capacitor.isNativePlatform()&&settings.cameraEngine==='native';
export function nativeInputs(available?:string[]):CameraInput[]{
    const cameras=currentCameraInventory()?.cameras??[];
    return cameras.filter(c=>(c.facing==='user'||c.facing==='environment')&&(!available||available.includes(c.id))).map(c=>{
        const eq=equivalentFocalLength(c);
        const values=cameras.filter(m=>m.facing===c.facing&&!m.physicalIds.length).map(equivalentFocalLength).filter((x):x is number=>x!==null);
        const main=values.filter(x=>x>=20&&x<=35).sort((a,b)=>Math.abs(a-27)-Math.abs(b-27))[0]??Math.min(...values);
        const ratio=eq!==null&&!c.physicalIds.length&&Number.isFinite(main)?Math.max(.1,Math.round(eq/main*10)/10):undefined;
        return {id:'native:'+c.id,nativeId:c.id,label:lensLabel(c),sourceLabel:(Capacitor.getPlatform()==='ios'?'AVFoundation ':'Camera2 ')+c.id,facing:c.facing as CameraFacing,equivalentFocalMm:ratio===undefined?undefined:eq??undefined,opticalZoom:ratio};
    });
}
export function nativeDimensions(video:HTMLVideoElement){return {width:Number(video.dataset.nativeWidth)||0,height:Number(video.dataset.nativeHeight)||0};}
export function takeNativeJpeg(aspect:number,mirror:boolean,instant:boolean){
    return nativeCamera.capture({aspect,mirror,instant});
}
