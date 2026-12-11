import { Capacitor } from '@capacitor/core';
import { encodeCaptureJpeg } from './captureEncoder';
import { getOriginalBlob } from './db';
import { canReuseRawJpeg } from './rawExport';
import { encodeExportOffscreen } from './exportEncoder';
import { log } from './logger';
import type { ExportMode, LocationDetails, OverlayFontFamily, OverlayFrame, OverlayTextAlignment, Photo, Settings, TimestampFormat } from '../types';
import { formatDMS, formatTimestamp } from './format';
import { loadDeviceFont, loadedDeviceFont } from './deviceFonts';

const OVERLAY_FONT_STACKS: Record<Exclude<OverlayFontFamily, `device:${string}`>, string> = {
    'android-ui': '"Roboto", "Timestamp Noto Sans Thai UI", "Noto Sans Thai UI", sans-serif',
    'noto-thai-ui': '"Timestamp Noto Sans Thai UI", "Noto Sans Thai UI", sans-serif',
    'noto-thai-looped-ui': '"Timestamp Noto Sans Thai Looped UI", "Noto Sans Thai Looped UI", sans-serif',
    'system-sans': 'system-ui, -apple-system, "Segoe UI", sans-serif',
    'arialmt': '"Timestamp ArialMT", "ArialMT", Arial, "Timestamp Noto Sans Thai UI", sans-serif',
    'legacy-serif': 'Georgia, "Noto Serif Thai", serif',
    'legacy-monospace': 'ui-monospace, monospace',
};

export function getOverlayFontStack(fontFamily: OverlayFontFamily): string {
    const selected = loadedDeviceFont(fontFamily);
    if (selected) return '"' + selected + '", ' + OVERLAY_FONT_STACKS['android-ui'];
    return OVERLAY_FONT_STACKS[fontFamily as keyof typeof OVERLAY_FONT_STACKS] ?? OVERLAY_FONT_STACKS['android-ui'];
}

function getBundledFontFamily(fontFamily: OverlayFontFamily): string | null {
    switch (fontFamily) {
        case 'arialmt':
        case 'android-ui':
        case 'noto-thai-ui':
            return 'Timestamp Noto Sans Thai UI';
        case 'noto-thai-looped-ui':
            return 'Timestamp Noto Sans Thai Looped UI';
        default:
            return null;
    }
}

export async function ensureOverlayFontReady(
    fontSize: number,
    fontFamily: OverlayFontFamily,
    fontWeight: number
): Promise<void> {
    if (!document.fonts?.load) return;

    if (fontFamily.startsWith('device:')) await loadDeviceFont(fontFamily);
    if(fontFamily==='arialmt'){
        try{await document.fonts.load(String(fontWeight)+' '+Math.max(1,Math.round(fontSize))+'px "Timestamp ArialMT"');}catch{}
    }
    // A selected font may not include Thai glyphs. Keep the original bundled fallback available.
    const bundledFontFamily = getBundledFontFamily(fontFamily.startsWith('device:') ? 'android-ui' : fontFamily);
    if (!bundledFontFamily) return;

    try {
        const font=String(fontWeight)+' '+Math.max(1,Math.round(fontSize))+'px "'+bundledFontFamily+'"';
        if(document.fonts.status==='loaded'&&document.fonts.check(font))return;
        await document.fonts.load(font);
        await document.fonts.ready;
    } catch {
        // Canvas will fall back to the remaining font stack if the bundled font cannot load.
    }
}

// Calculate crop region for object-fit: cover
export function calculateCoverCrop(
    videoW: number,
    videoH: number,
    vfW: number,
    vfH: number
): { sx: number; sy: number; sw: number; sh: number } {
    const videoRatio = videoW / videoH;
    const vfRatio = vfW / vfH;

    let sw: number, sh: number;

    if (videoRatio > vfRatio) {
        // Video is wider, crop sides
        sh = videoH;
        sw = videoH * vfRatio;
    } else {
        // Video is taller, crop top/bottom
        sw = videoW;
        sh = videoW / vfRatio;
    }

    const sx = (videoW - sw) / 2;
    const sy = (videoH - sh) / 2;

    return { sx, sy, sw, sh };
}

// Build overlay text lines
export function buildOverlayGroups(
    timeValueISO: string,
    format: TimestampFormat,
    locationEnabled: boolean,
    showLatLng: boolean,
    showAddress: boolean,
    showSubdistrict: boolean,
    showDistrict: boolean,
    showProvince: boolean,
    showRemark: boolean,
    lat: number | null,
    lng: number | null,
    address: string | null,
    details: LocationDetails | null,
    remark: string | undefined
): { timeLines: string[]; locationLines: string[] } {
    const date = new Date(timeValueISO);
    const formatted = formatTimestamp(date, format);

    const timeLines: string[] = [
        `Network: ${formatted}`,
        `Local: ${formatted}`,
    ];
    const locationLines: string[] = [];

    if (locationEnabled) {
        if (showLatLng && lat !== null && lng !== null) {
            locationLines.push(format === 'sample-overlay' ? formatDMS(lat, lng) : `${lat.toFixed(6)}, ${lng.toFixed(6)}`);
        }
        if (showAddress && address) {
            locationLines.push(address);
        }
        if (showSubdistrict && details?.subdistrict) locationLines.push(`แขวง/ตำบล: ${details.subdistrict}`);
        if (showDistrict && details?.district) locationLines.push(`เขต/อำเภอ: ${details.district}`);
        if (showProvince && details?.province) locationLines.push(`จังหวัด: ${details.province}`);
    }
    if (showRemark && remark?.trim()) locationLines.push(`Remark : ${remark.trim()}`);

    return { timeLines, locationLines };
}

type OverlayContext=CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D;
function wrapOverlayText(ctx: OverlayContext, text: string, maxWidth: number): string[] {
    if (ctx.measureText(text).width <= maxWidth) return [text];

    const tokens = text.includes(' ') ? text.split(/\s+/) : Array.from(text);
    const lines: string[] = [];
    let line = '';
    for (const token of tokens) {
        const next = line ? `${line}${text.includes(' ') ? ' ' : ''}${token}` : token;
        if (line && ctx.measureText(next).width > maxWidth) {
            lines.push(line);
            line = token;
        } else {
            line = next;
        }
    }
    if (line) lines.push(line);
    return lines;
}

// Render overlay text into a normalized frame. Long text wraps and continues below the frame.
export function renderOverlayInFrame(
    ctx: OverlayContext,
    canvasW: number,
    canvasH: number,
    lines: string[],
    frame: OverlayFrame,
    alignment: OverlayTextAlignment,
    padding: number,
    fontSize: number,
    fontFamily: OverlayFontFamily,
    fontWeight: number,
    strokeWidth: number,
    fontHeightScale: number
): void {
    ctx.save();

    // Font setup
    ctx.font = `${fontWeight} ${fontSize}px ${getOverlayFontStack(fontFamily)}`;

    const heightScale = Math.max(0.5, fontHeightScale);
    const lineHeight = fontSize * 1.3 * heightScale;
    const frameX = frame.x * canvasW;
    const frameY = frame.y * canvasH;
    const frameWidth = frame.width * canvasW;
    const frameHeight = frame.height * canvasH;
    const maxWidth = Math.max(1, frameWidth - padding * 2);
    const wrappedLines = lines.flatMap((line) => wrapOverlayText(ctx, line, maxWidth));
    const textHeight = wrappedLines.length * lineHeight;
    const availableHeight = Math.max(0, frameHeight - padding * 2);

    ctx.textAlign = alignment.horizontal;
    ctx.textBaseline = 'top';
    const textX = alignment.horizontal === 'left'
        ? frameX + padding
        : alignment.horizontal === 'right'
            ? frameX + frameWidth - padding
            : frameX + frameWidth / 2;
    const startY = textHeight > availableHeight || alignment.vertical === 'top'
        ? frameY + padding
        : alignment.vertical === 'bottom'
            ? frameY + frameHeight - padding - textHeight
            : frameY + (frameHeight - textHeight) / 2;

    // Shadow settings
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = Math.max(1, strokeWidth * 1.2);
    ctx.shadowOffsetX = Math.max(0.5, strokeWidth * 0.55);
    ctx.shadowOffsetY = Math.max(0.5, strokeWidth * 0.55);

    wrappedLines.forEach((line, i) => {
        const lineY = startY + i * lineHeight;

        // Stroke (outline)
        if (strokeWidth > 0) {
            ctx.strokeStyle = 'rgba(0,0,0,0.85)';
            ctx.lineWidth = strokeWidth;
            ctx.lineJoin = 'round';
            ctx.save();
            ctx.translate(textX, lineY);
            ctx.scale(1, heightScale);
            ctx.strokeText(line, 0, 0);
            ctx.restore();
        }

        // Fill (white text)
        ctx.fillStyle = '#FFFFFF';
        ctx.save();
        ctx.translate(textX, lineY);
        ctx.scale(1, heightScale);
        ctx.fillText(line, 0, 0);
        ctx.restore();
    });

    ctx.restore();
}

// Calculate font size
export function calculateFontSize(
    outputW: number,
    outputH: number,
    fontMode: 'auto' | 'fixed',
    autoScale: number,
    fixedPx: number
): number {
    if (fontMode === 'fixed') {
        return fixedPx;
    }
    // Auto: base on smaller dimension
    const base = Math.min(outputW, outputH) * 0.028;
    return Math.round(base * autoScale);
}

export type OverlaySource = Pick<Photo,'timeValueISO'|'locationLatitude'|'locationLongitude'|'locationAddress'|'locationDetails'|'remark'>;

export function getPhotoOverlay(photo:OverlaySource,settings:Settings) {
    const own=photo.locationLatitude!==undefined||photo.locationLongitude!==undefined;
    return buildOverlayGroups(
        photo.timeValueISO,settings.timestampFormat,settings.locationEnabled,
        settings.showLatLng,settings.showAddress,settings.showSubdistrict,
        settings.showDistrict,settings.showProvince,settings.showRemark,
        own ? photo.locationLatitude ?? null : settings.latitude,own ? photo.locationLongitude ?? null : settings.longitude,
        own ? photo.locationAddress ?? null : settings.cachedAddress,
        own ? photo.locationDetails ?? null : settings.locationDetails,
        photo.remark
    );
}

export function overlayFontSize(outputW:number,outputH:number,settings:Settings,scale:number) {
    return calculateFontSize(outputW,outputH,settings.fontMode,settings.fontAutoScale,settings.fontFixedPx)*scale;
}

// One text renderer for both exported images and the transparent camera layers.
export function drawOverlayLayer(ctx:OverlayContext,canvasW:number,canvasH:number,
    outputW:number,outputH:number,scale:number,settings:Settings,lines:string[],layer:'time'|'location') {
    if(!lines.length)return;
    if(!Capacitor.isNativePlatform()){
        drawWebOverlayLayer(ctx,canvasW,canvasH,outputW,outputH,settings,lines,layer);
        return;
    }
    renderOverlayInFrame(ctx,canvasW,canvasH,lines,
        layer==='time'?settings.timeFrame:settings.locationFrame,
        layer==='time'?settings.timeTextAlignment:settings.locationTextAlignment,
        settings.overlayPadding*scale,overlayFontSize(outputW,outputH,settings,scale),
        settings.overlayFontFamily,settings.overlayFontWeight,settings.overlayStrokeWidth*scale,settings.overlayFontHeightScale);
}

// Layout text in image coordinates, never in CSS pixels or a reduced preview's
// raster coordinates. Explicit left anchors avoid browser-dependent right
// alignment under translated/scaled Canvas contexts.
function drawWebOverlayLayer(ctx:OverlayContext,cw:number,ch:number,ow:number,oh:number,
    settings:Settings,lines:string[],layer:'time'|'location') {
    if(!(cw>0&&ch>0&&ow>0&&oh>0))return;
    const frame=layer==='time'?settings.timeFrame:settings.locationFrame;
    const align=layer==='time'?settings.timeTextAlignment:settings.locationTextAlignment;
    const bound=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
    const safe=(v:number,fallback:number)=>Number.isFinite(v)?v:fallback;
    const x=bound(safe(frame.x,0),0,.99)*ow,y=bound(safe(frame.y,0),0,.99)*oh;
    const w=bound(safe(frame.width,1)*ow,Math.min(ow-x,1),ow-x);
    const h=bound(safe(frame.height,1)*oh,Math.min(oh-y,1),oh-y);
    const padding=bound(safe(settings.overlayPadding,26),0,Math.min(w,h)*.2);
    const stroke=bound(safe(settings.overlayStrokeWidth,.4),0,Math.min(w,h)*.05);
    const margin=Math.min(Math.min(w,h)*.22,Math.max(padding,stroke+2));
    const availableW=Math.max(1,w-margin*2);
    const availableH=Math.max(1,h-margin*2);
    const stretch=bound(safe(settings.overlayFontHeightScale,1),.5,3);
    let fontSize=bound(safe(overlayFontSize(ow,oh,settings,1),32),1,Math.max(1,Math.min(ow,oh)));
    const setFont=()=>{ctx.font=String(settings.overlayFontWeight)+' '+fontSize+'px '+getOverlayFontStack(settings.overlayFontFamily);};
    ctx.save();
    ctx.scale(cw/ow,ch/oh);
    ctx.direction='ltr';
    ctx.textAlign='left';
    ctx.textBaseline='alphabetic';
    const wrap=()=>{
        setFont();
        return lines.flatMap(line=>{
            const words=wrapOverlayText(ctx,line,availableW);
            return words.flatMap(word=>{
                if(ctx.measureText(word).width<=availableW)return [word];
                // Split even an unbroken Thai address or long token safely.
                const chunks:string[]=[];let current='';
                for(const char of Array.from(word)){
                    if(current&&ctx.measureText(current+char).width>availableW){chunks.push(current);current=char;}
                    else current+=char;
                }
                if(current)chunks.push(current);
                return chunks;
            });
        });
    };
    let wrapped=wrap();
    let lineHeight=fontSize*1.3*stretch;
    // Preserve user's frame and alignment; shrink only when text would overflow it.
    for(let i=0;i<12&&wrapped.length*lineHeight>availableH&&fontSize>1;i++){
        fontSize=Math.max(1,fontSize*Math.min(.92,availableH/(wrapped.length*lineHeight)));
        wrapped=wrap();lineHeight=fontSize*1.3*stretch;
    }
    const total=wrapped.length*lineHeight;
    const start=align.vertical==='bottom'?y+h-margin-total:align.vertical==='middle'?y+(h-total)/2:y+margin;
    ctx.lineJoin='round';ctx.lineWidth=stroke;
    ctx.strokeStyle='rgba(0,0,0,.85)';ctx.fillStyle='#fff';
    for(let i=0;i<wrapped.length;i++){
        const line=wrapped[i],m=ctx.measureText(line);
        const left=Math.max(0,m.actualBoundingBoxLeft||0);
        const right=Math.max(m.width,m.actualBoundingBoxRight||0);
        const ink=left+right;
        const horizontalScale=Math.min(1,availableW/Math.max(1,ink));
        const inkWidth=ink*horizontalScale;
        const edge=align.horizontal==='right'?x+w-margin-inkWidth:align.horizontal==='center'?x+(w-inkWidth)/2:x+margin;
        const asc=m.actualBoundingBoxAscent||fontSize*.8;
        const desc=m.actualBoundingBoxDescent||fontSize*.2;
        const baseline=bound(start+i*lineHeight+asc*stretch,margin+asc*stretch,Math.max(margin+asc*stretch,oh-margin-desc*stretch));
        ctx.save();
        ctx.translate(edge+left*horizontalScale,baseline);
        ctx.scale(horizontalScale,stretch);
        if(stroke>0)ctx.strokeText(line,0,0);
        ctx.fillText(line,0,0);
        ctx.restore();
    }
    ctx.restore();
}

// Shared capture dimensions (including digital zoom) without allocating a canvas.
export function calculateCaptureCrop(videoW:number,videoH:number,vfW:number,vfH:number,zoom=1) {
    const crop=calculateCoverCrop(videoW,videoH,vfW,vfH);
    const factor=Math.max(1,Math.min(3,Number.isFinite(zoom)?zoom:1));
    const sw=crop.sw/factor,sh=crop.sh/factor;
    return {sx:crop.sx+(crop.sw-sw)/2,sy:crop.sy+(crop.sh-sh)/2,sw,sh,
        outW:Math.max(1,Math.round(sw)),outH:Math.max(1,Math.round(sh))};
}

export function getLiveOutputGeometry(vfW:number,vfH:number,settings:Settings,adaptivePreset=false) {
    const ratio=settings.outputMode==='preset'?settings.presetSize.w/settings.presetSize.h:adaptivePreset?3/4:vfW/vfH;
    const w=Math.min(vfW,vfH*ratio),h=w/ratio;
    const output={x:(vfW-w)/2,y:(vfH-h)/2,w,h};
    // Cover retains the full capture preview and shows the exact export crop.
    // Contain displays the entire exported frame, including its black letterbox.
    if(adaptivePreset){
        // Preserve contain as an uncropped 3:4 camera composition inside the preset.
        const sourceRatio=settings.outputMode==='preset'&&settings.fitMode==='contain'?3/4:ratio;
        const sw=Math.min(w,h*sourceRatio),sh=sw/sourceRatio;
        return {output,source:{x:(vfW-sw)/2,y:(vfH-sh)/2,w:sw,h:sh}};
    }
    const factor=settings.outputMode==='preset'&&settings.fitMode==='contain'?Math.min(w/vfW,h/vfH):1;
    const source={x:(vfW-vfW*factor)/2,y:(vfH-vfH*factor)/2,w:vfW*factor,h:vfH*factor};
    return {output,source};
}

// Render photo to canvas with overlay
export async function renderPhotoToCanvas(
    photo: Photo,
    settings: Settings,
    maxPreviewSize?: number,
    beforePreviewDraw?:()=>Promise<void>,
    onTiming?:(timing:{read:number;decode:number;draw:number})=>void,
    mode:ExportMode='stamp'
): Promise<HTMLCanvasElement> {
    return renderPhotoSurface(photo,settings,maxPreviewSize,beforePreviewDraw,onTiming,mode,false) as Promise<HTMLCanvasElement>;
}

async function renderPhotoSurface(
    photo: Photo,
    settings: Settings,
    maxPreviewSize: number|undefined,
    beforePreviewDraw: (()=>Promise<void>)|undefined,
    onTiming: ((timing:{read:number;decode:number;draw:number})=>void)|undefined,
    mode: ExportMode,
    offscreen: boolean
): Promise<HTMLCanvasElement|OffscreenCanvas> {
    // Create image from blob
    const started=performance.now();
    const ow=settings.outputMode==='original'?photo.width:settings.presetSize.w;
    const oh=settings.outputMode==='original'?photo.height:settings.presetSize.h;
    const previewScale=maxPreviewSize?Math.min(1,maxPreviewSize/Math.max(ow,oh)):1;
    const reference=settings.outputMode==='original'&&Number.isFinite(photo.overlayReferenceWidth)&&Number.isFinite(photo.overlayReferenceHeight)&&photo.overlayReferenceWidth!>=ow&&photo.overlayReferenceHeight!>=oh;
    const rw=reference?photo.overlayReferenceWidth!:ow,rh=reference?photo.overlayReferenceHeight!:oh;
    const fontReady=mode==='stamp'?ensureOverlayFontReady(overlayFontSize(rw,rh,settings,previewScale*Math.min(ow/rw,oh/rh)),settings.overlayFontFamily,settings.overlayFontWeight):Promise.resolve();
    const original=await getOriginalBlob(photo);
    const readAt=performance.now();
    const longest=Math.max(photo.width,photo.height);
    const decodeScale=maxPreviewSize&&longest>maxPreviewSize*2?maxPreviewSize*2/longest:1;
    const img=decodeScale<1?await createImageBitmap(original,{resizeWidth:Math.max(1,Math.round(photo.width*decodeScale)),resizeHeight:Math.max(1,Math.round(photo.height*decodeScale)),resizeQuality:'high'}):await createImageBitmap(original);

    const decodedAt=performance.now();
    let outputW: number, outputH: number;

    if (settings.outputMode === 'original') {
        outputW = photo.width;
        outputH = photo.height;
    } else {
        outputW = settings.presetSize.w;
        outputH = settings.presetSize.h;
    }

    // Scale for preview if needed
    let scale = 1;
    if (maxPreviewSize) {
        const maxDim = Math.max(outputW, outputH);
        if (maxDim > maxPreviewSize) {
            scale = maxPreviewSize / maxDim;
        }
    }

    if(beforePreviewDraw)await beforePreviewDraw();
    const canvasW = Math.round(outputW * scale);
    const canvasH = Math.round(outputH * scale);

    // The DOM canvas async encoder can wait several seconds for idle tasks
    // in Android WebView. OffscreenCanvas uses a separate encoding path,
    // preserving the exact renderer, fonts, geometry and output quality.
    const canvas=offscreen?new OffscreenCanvas(canvasW,canvasH):document.createElement('canvas');
    if(!offscreen){canvas.width=canvasW;canvas.height=canvasH;}
    const ctx=canvas.getContext('2d',{alpha:false}) as OverlayContext|null;
    if(!ctx){img.close();throw Error('Export canvas unavailable');}

    // Opaque JPEGs covering the output need no extra background paint.
    if(original.type!=='image/jpeg'||(settings.outputMode==='preset'&&settings.fitMode==='contain')){
        ctx.fillStyle='#000000';ctx.fillRect(0,0,canvasW,canvasH);
    }

    // Draw image
    if (settings.outputMode === 'original') {
        // Capture already stores the final orientation, including front-camera mirroring.
        // fromFrontMirror is provenance, not a render-time transform.
        ctx.drawImage(img, 0, 0, canvasW, canvasH);
    } else {
        // Preset: contain or cover
        const imgRatio = img.width / img.height;
        const canvasRatio = canvasW / canvasH;

        let drawW: number, drawH: number, drawX: number, drawY: number;
        let srcX = 0, srcY = 0, srcW = img.width, srcH = img.height;

        if (settings.fitMode === 'contain') {
            // Contain: fit inside, may have letterbox
            if (imgRatio > canvasRatio) {
                drawW = canvasW;
                drawH = canvasW / imgRatio;
            } else {
                drawH = canvasH;
                drawW = canvasH * imgRatio;
            }
            drawX = (canvasW - drawW) / 2;
            drawY = (canvasH - drawH) / 2;
        } else {
            // Cover: fill canvas, may crop
            if (imgRatio > canvasRatio) {
                // Image wider, crop sides
                srcH = img.height;
                srcW = img.height * canvasRatio;
                srcX = (img.width - srcW) / 2;
            } else {
                // Image taller, crop top/bottom
                srcW = img.width;
                srcH = img.width / canvasRatio;
                srcY = (img.height - srcH) / 2;
            }
            drawX = 0;
            drawY = 0;
            drawW = canvasW;
            drawH = canvasH;
        }

        ctx.drawImage(img, srcX, srcY, srcW, srcH, drawX, drawY, drawW, drawH);
    }

    img.close();

    if(mode==='stamp'){
        const overlay=getPhotoOverlay(photo,settings);
        // Original captures keep their true cropped pixel size, but stamps retain the
        // same relative sizing/padding as the 1x live preview. Older/imported images
        // and preset output retain the existing rendering behavior.
        const useReference=settings.outputMode==='original'
            && Number.isFinite(photo.overlayReferenceWidth) && Number.isFinite(photo.overlayReferenceHeight)
            && photo.overlayReferenceWidth!>=outputW && photo.overlayReferenceHeight!>=outputH;
        const refW=useReference?photo.overlayReferenceWidth!:outputW;
        const refH=useReference?photo.overlayReferenceHeight!:outputH;
        const overlayScale=scale*Math.min(outputW/refW,outputH/refH);
        await fontReady;
        drawOverlayLayer(ctx,canvasW,canvasH,refW,refH,overlayScale,settings,overlay.timeLines,'time');
        drawOverlayLayer(ctx,canvasW,canvasH,refW,refH,overlayScale,settings,overlay.locationLines,'location');
    }
    onTiming?.({read:readAt-started,decode:decodedAt-readAt,draw:performance.now()-decodedAt});
    return canvas;
}

// Export photo to blob
export async function renderPhotoToBlob(
    photo: Photo,
    settings: Settings,
    format: 'jpeg' | 'png',
    quality: number,
    mode:ExportMode='stamp'
): Promise<Blob> {
    if(mode==='raw'&&format==='jpeg'&&Math.abs(quality-.92)<1e-6){
        const start=performance.now();
        const original=await getOriginalBlob(photo);
        if(await canReuseRawJpeg(original,photo,settings,format,quality)){
            log('Export RAW direct '+photo.width+'x'+photo.height+': '+Math.round(performance.now()-start)+'ms');
            return original;
        }
    }
    let timing={read:0,decode:0,draw:0};
    const mime=format==='jpeg'?'image/jpeg':'image/png';
    const options={type:mime,quality:format==='jpeg'?quality:undefined};
    const record=(w:number,h:number,encodeAt:number,engine:string)=>{
        log('Export render '+w+'x'+h+' '+format+': read '+Math.round(timing.read)+'ms, decode '+Math.round(timing.decode)+'ms, draw '+Math.round(timing.draw)+'ms, encode '+Math.round(performance.now()-encodeAt)+'ms ('+engine+')');
    };
    if(typeof OffscreenCanvas!=='undefined'&&typeof OffscreenCanvas.prototype.convertToBlob==='function'){
        let surface:HTMLCanvasElement|OffscreenCanvas|undefined;
        try{
            surface=await renderPhotoSurface(photo,settings,undefined,undefined,t=>{timing=t;},mode,true);
            const w=surface.width,h=surface.height,encodeAt=performance.now();
            const {blob,engine}=await encodeExportOffscreen(surface as OffscreenCanvas,mime,options.quality);
            if(!blob.size||blob.type!==mime)throw Error('Offscreen encoder returned wrong format');
            record(w,h,encodeAt,engine);
            return blob;
        }catch(error){
            log('Offscreen worker unavailable; retrying compatible encoder: '+String(error),'warn');
            if(surface){surface.width=0;surface.height=0;surface=undefined;}
            try{
                surface=await renderPhotoSurface(photo,settings,undefined,undefined,t=>{timing=t;},mode,true);
                const w=surface.width,h=surface.height,encodeAt=performance.now();
                const blob=await (surface as OffscreenCanvas).convertToBlob(options);
                if(!blob.size||blob.type!==mime)throw Error('Offscreen encoder returned wrong format');
                record(w,h,encodeAt,'offscreen-fallback');
                return blob;
            }catch(fallbackError){log('Offscreen export unavailable: '+String(fallbackError),'warn');}
        }finally{
            if(surface){surface.width=0;surface.height=0;}
        }
    }
    const canvas=await renderPhotoToCanvas(photo,settings,undefined,undefined,t=>{timing=t;},mode);
    const w=canvas.width,h=canvas.height,encodeAt=performance.now();
    try{
        const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Failed to create blob')),mime,options.quality));
        record(w,h,encodeAt,'html');
        return blob;
    }finally{canvas.width=0;canvas.height=0;}
}

// Process imported image (strip EXIF, fix orientation)
export async function processImportedImage(file: File): Promise<{
    blob: Blob;
    width: number;
    height: number;
}> {
    const img = await createImageBitmap(file);

    const width=img.width,height=img.height;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d')!;
    try {ctx.drawImage(img,0,0);} finally {img.close();}

    const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
            (b) => {canvas.width=0;canvas.height=0;b?resolve(b):reject(new Error('Failed to process image'));},
            'image/jpeg',
            0.92
        );
    });

    return { blob, width, height };
}

// Capture frame from video
export function captureFromVideo(
    video: HTMLVideoElement,
    vfWidth: number,
    vfHeight: number,
    isFrontCamera: boolean,
    zoom = 1
): { blob: Promise<Blob>; width: number; height: number } {
    const videoW = video.videoWidth;
    const videoH = video.videoHeight;

    // Calculate crop to match viewfinder
    if (!videoW || !videoH || !vfWidth || !vfHeight) throw new Error('Camera frame is not ready');
    const {sx,sy,sw,sh,outW,outH}=calculateCaptureCrop(videoW,videoH,vfWidth,vfHeight,zoom);

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d',{alpha:false,willReadFrequently:false})!;

    if (isFrontCamera) {
        // Mirror for front camera
        ctx.translate(outW, 0);
        ctx.scale(-1, 1);
    }

    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);

    const blobPromise = encodeCaptureJpeg(canvas, 0.92);

    return { blob: blobPromise, width: outW, height: outH };
}
