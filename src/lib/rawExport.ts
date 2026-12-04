import type {Photo,Settings} from '../types';

const LUMA=[16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99];
const CHROMA=[17,18,24,47,99,99,99,99,18,21,26,66,99,99,99,99,24,26,56,99,99,99,99,99,47,66,99,99,99,99,99,99,...Array(32).fill(99)];
const ZIGZAG=[0,1,8,16,9,2,3,10,17,24,32,25,18,11,4,5,12,19,26,33,40,48,41,34,27,20,13,6,7,14,21,28,35,42,49,56,57,50,43,36,29,22,15,23,30,37,44,51,58,59,52,45,38,31,39,46,53,60,61,54,47,55,62,63];
const q92=(base:number[])=>ZIGZAG.map(i=>Math.max(1,Math.min(255,Math.floor((base[i]*16+50)/100))));
const tables=[q92(LUMA),q92(CHROMA)];
// The Chromium encoder embeds this standard sRGB ICC profile. Exact digest,
// not arbitrary APP2 data, keeps RAW export free of unrelated metadata.
const SRGB_ICC='c3bb12de30d7357252ec3a5ec781bd2f8a6dd8c69dd7d3de97bbac262d9e1fd4';
async function standardIcc(bytes:Uint8Array):Promise<boolean>{
    if(bytes.length!==470||!globalThis.crypto?.subtle)return false;
    const digest=await crypto.subtle.digest('SHA-256',bytes.slice().buffer);
    return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')===SRGB_ICC;
}
export async function canReuseRawJpeg(blob:Blob,photo:Photo,settings:Settings,format:'jpeg'|'png',quality:number):Promise<boolean>{
    if(format!=='jpeg'||blob.type!=='image/jpeg'||Math.abs(quality-.92)>1e-6||
        (photo.sourceJpegQuality!==undefined&&Math.abs(photo.sourceJpegQuality-quality)>1e-6))return false;
    if(settings.outputMode!=='original'&&(settings.presetSize.w!==photo.width||settings.presetSize.h!==photo.height))return false;
    // Restrict reuse to baseline JPEGs with standard quantization, correct
    // dimensions and no EXIF, ICC, comment or other private metadata.
    const b=new Uint8Array(await blob.slice(0,65536).arrayBuffer());
    if(b[0]!==255||b[1]!==216)return false;
    let pos=2,dimensions=false,qualityMatches=true;const found=new Set<number>();
    while(pos+4<=b.length){
        if(b[pos++]!==255)return false;
        while(b[pos]===255)pos++;
        const marker=b[pos++];
        if(marker===218)return dimensions&&qualityMatches&&found.has(0)&&found.has(1);
        if(marker===217||pos+2>b.length)return false;
        const len=(b[pos]<<8)|b[pos+1];const end=pos+len;
        if(len<2||end>b.length)return false;
        if(marker===226){
            if(!await standardIcc(b.subarray(pos+2,end)))return false;
        }else if(marker>=224&&marker<=239&&marker!==224)return false;
        if(marker===254)return false;
        if(marker===224&& (len!==16||b[pos+2]!==74||b[pos+3]!==70||b[pos+4]!==73||b[pos+5]!==70||b[pos+6]!==0||b[pos+14]!==0||b[pos+15]!==0))return false;
        if(marker===192){
            if(len<8||b[pos+2]!==8||b[pos+7]!==3)return false;
            dimensions=((b[pos+3]<<8)|b[pos+4])===photo.height&&((b[pos+5]<<8)|b[pos+6])===photo.width;
        }else if(marker>=192&&marker<=207&&marker!==196)return false;
        if(marker===219){
            let i=pos+2;
            while(i<end){
                const table=b[i++];if(table>1||i+64>end)return false;
                if(!tables[table].every((v,j)=>v===b[i+j]))qualityMatches=false;
                found.add(table);i+=64;
            }
        }
        pos=end;
    }
    return false;
}
