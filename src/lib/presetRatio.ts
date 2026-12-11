export const RATIOS=['1:1','4:3','3:2','16:9','18:9','19.5:9','20:9','21:9','5:4'] as const;
export type Orientation='portrait'|'landscape';
export type Size={w:number;h:number};
function gcd(a:number,b:number):number{return b?gcd(b,a%b):a;}
export function ratioParts(value:string):[number,number]|null{
    const match=/^([0-9]{1,3}(?:[.][0-9]{1})?):([0-9]{1,3}(?:[.][0-9]{1})?)$/.exec(value.trim());
    if(!match)return null;
    const a=Number(match[1]),b=Number(match[2]);
    if(a<=0||b<=0||a>100||b>100||Math.max(a,b)/Math.min(a,b)>10)return null;
    const x=Math.round(a*100),y=Math.round(b*100),d=gcd(x,y);
    return [Math.max(x,y)/d,Math.min(x,y)/d];
}
export function selectedRatio(size:Size):string{
    const long=Math.max(size.w,size.h),short=Math.min(size.w,size.h);
    const match=RATIOS.find(r=>{const p=ratioParts(r)!;return long*p[1]===short*p[0];});
    if(match)return match;
    const d=gcd(long,short);return d>0?(long/d)+':'+(short/d):'4:3';
}
export function sizeForRatio(value:string,orientation:Orientation,previous:Size):Size|null{
    const p=ratioParts(value);if(!p)return null;
    const long=Math.max(previous.w,previous.h);
    // Preserve the existing longest edge as closely as possible; bounded canvas allocation.
    const edge=Math.max(320,Math.min(4096,Number.isFinite(long)?long:2340));
    const scale=Math.max(1,Math.min(Math.floor(4096/p[0]),Math.round(edge/p[0])));const w=p[0]*scale,h=p[1]*scale;
    return orientation==='landscape'?{w,h}:{w:h,h:w};
}
