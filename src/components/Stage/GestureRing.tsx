import {memo,useLayoutEffect,useRef} from 'react';
import {Hand,ThumbsUp} from 'lucide-react';

// One fixed SVG path, explicit circumference in SVG units, no pathLength
// normalization or repeated short dashes. Both phases animate only dash offset.
const R=46,C=2*Math.PI*R;
const PATH='M 50 4 A 46 46 0 1 1 50 96 A 46 46 0 1 1 50 4';
type Props={progress:number;confirming:boolean;gesture?:string;diameter:number;holdMs:number;countdown:{id:number;ms:number;gesture:string;startedAt:number}|null;onComplete:(id:number)=>void};
const clamp=(n:number)=>Math.max(0,Math.min(1,Number.isFinite(n)?n:0));
export default memo(function GestureRing({progress,confirming,gesture,diameter,holdMs,countdown,onComplete}:Props){
    const path=useRef<SVGPathElement>(null);
    const motion=useRef<Animation|null>(null);
    const icon=useRef<HTMLDivElement>(null);
    const confirmStart=useRef<number|null>(null);
    const lastSample=useRef({gesture,progress:0});
    const complete=useRef(onComplete);complete.current=onComplete;
    const id=countdown?.id,ms=countdown?.ms;
    useLayoutEffect(()=>{
        const node=path.current;if(!node)return;
        const stop=()=>{motion.current?.cancel();motion.current=null;};
        if(id!==undefined&&ms!==undefined){
            stop();confirmStart.current=null;
            const green='#22C55E',yellow='#FACC15';
            const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            const flashMs=200;
            const split=Math.min(.5,flashMs/ms);
            const beforeYellow=Math.max(0,split-.001);
            const width=10*100/Math.max(1,diameter);
            const keyframes:Keyframe[]=[
                {offset:0,stroke:green,strokeDashoffset:'0px',strokeWidth:reduced?width:width*.5,opacity:1},
                {offset:split*.24,stroke:green,strokeDashoffset:'0px',strokeWidth:width,opacity:1},
                {offset:split*.52,stroke:green,strokeDashoffset:'0px',strokeWidth:width,opacity:reduced?1:.35},
                {offset:beforeYellow,stroke:green,strokeDashoffset:'0px',strokeWidth:width,opacity:1},
                {offset:split,stroke:yellow,strokeDashoffset:C+'px',strokeWidth:width,opacity:1},
                {offset:1,stroke:yellow,strokeDashoffset:'0px',strokeWidth:width,opacity:1}
            ];
            // One animation clock for feedback and countdown. The green pulse
            // consumes the first 200ms of the chosen delay, not extra time.
            const animation=node.animate(keyframes,{duration:ms,easing:'linear',fill:'forwards'});
            motion.current=animation;
            const fadeEnd=Math.min(1,split+300/ms);
            const iconMotion=icon.current?.animate([
                {offset:0,color:green,opacity:1,transform:'scale(1)'},
                {offset:beforeYellow,color:green,opacity:1,transform:'scale(1)'},
                {offset:split,color:yellow,opacity:1,transform:'scale(1)'},
                {offset:fadeEnd,color:yellow,opacity:0,transform:reduced?'scale(1)':'scale(.92)'},
                {offset:1,color:yellow,opacity:0,transform:reduced?'scale(1)':'scale(.92)'}
            ],{duration:ms,easing:'linear',fill:'forwards'});
            // Align with the native confirmation event even if React commits late.
            const elapsed=Math.min(ms,Math.max(0,performance.now()-(countdown?.startedAt??performance.now())));
            animation.currentTime=elapsed;
            if(iconMotion)iconMotion.currentTime=elapsed;
            let frame=0;
            animation.onfinish=()=>{node.style.strokeDashoffset='0px';frame=requestAnimationFrame(()=>complete.current(id));};
            return()=>{cancelAnimationFrame(frame);animation.onfinish=null;animation.cancel();iconMotion?.cancel();if(motion.current===animation)motion.current=null;};
        }
    },[id,ms]);
    useLayoutEffect(()=>{
        const node=path.current;if(!node||id!==undefined)return;
        const stop=()=>{motion.current?.cancel();motion.current=null;};
        const offset=(p:number)=>(C*(1-clamp(p)))+'px';
        if(!confirming){
            stop();confirmStart.current=null;node.style.strokeDashoffset='0px';return;
        }
        // The first valid observation starts a smooth display clock. Later AI
        // observations do not restart it; the native gate alone can confirm.
        // Hold short of a full ring until the native gate actually confirms.
        const previous=lastSample.current;
        lastSample.current={gesture,progress};
        if(confirmStart.current!==null&&previous.gesture===gesture&&progress>=previous.progress)return;
        const p=Math.min(.96,clamp(progress));
        confirmStart.current=performance.now()-p*holdMs;
        stop();node.style.strokeDashoffset=offset(p);
        motion.current=node.animate([{strokeDashoffset:offset(p)},{strokeDashoffset:offset(.96)}],{duration:Math.max(1,(.96-p)*holdMs),easing:'linear',fill:'forwards'});
    },[confirming,id,progress,gesture,holdMs]);
    useLayoutEffect(()=>()=>{motion.current?.cancel();motion.current=null;confirmStart.current=null;},[]);
    const mode=countdown?'countdown':confirming?'confirm':'track';
    const width=(countdown?10:confirming?3:1.5)*100/Math.max(1,diameter);
    return <><svg viewBox="0 0 100 100">
        <path key={id===undefined?'white':'yellow-'+id} ref={path} className={'gesture-ring-path gesture-ring-'+mode} d={PATH}
            style={{strokeWidth:width,strokeDasharray:C+' '+C}} data-progress={countdown?undefined:progress}/>
    </svg>
    {countdown&&<div ref={icon} className="gesture-confirm-icon" data-gesture={countdown.gesture} aria-hidden="true">
        {countdown.gesture==='Thumb_Up'?<ThumbsUp/>:countdown.gesture==='Victory'?
            <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M13 26 8 8Q7 4 11 3Q14 2 16 7L22 22 30 6Q32 2 36 4Q39 6 37 10L30 27Q39 23 40 31L38 40Q32 48 20 44L10 34Q6 27 13 26Z"/>
                <path d="M22 22 20 31M30 27 27 34M13 26Q19 23 24 29"/>
            </svg>:<Hand/>}
    </div>}
    </>;
});
