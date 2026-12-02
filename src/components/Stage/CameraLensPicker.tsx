import { useEffect, useLayoutEffect, useRef, useState, useId } from 'react';
import { Camera, Check, ChevronUp } from 'lucide-react';
import { useBackHandler } from '../../lib/backNavigation';
import type { CameraInput, CameraFacing } from '../../types';

type Props={inputs:CameraInput[];facing:CameraFacing;activeId:string|null;enabled:boolean;onSelect:(id:string)=>void};

export default function CameraLensPicker({inputs,facing,activeId,enabled,onSelect}:Props){
    const lenses=inputs.filter(c=>c.facing===facing);
    const [open,setOpen]=useState(false);
    const rootRef=useRef<HTMLDivElement>(null);
    const triggerRef=useRef<HTMLButtonElement>(null);
    const listRef=useRef<HTMLDivElement>(null);
    const menuId=useId();
    const side=facing==='user'?'กล้องหน้า':'กล้องหลัง';
    const activeIndex=lenses.findIndex(c=>c.id===activeId);
    const opticalTitle=(n:number)=>Number.isInteger(n)?n+'\u00d7':n.toFixed(1)+'\u00d7';
    const title=activeIndex>=0&&lenses[activeIndex].opticalZoom?opticalTitle(lenses[activeIndex].opticalZoom!):activeIndex>=0?'เลนส์ '+(activeIndex+1):'เลือกเลนส์';
    const visible=enabled&&lenses.length>1;
    const expanded=open&&visible;
    const dismiss=(focus=true)=>{setOpen(false);if(focus)triggerRef.current?.focus({preventScroll:true});};
    useBackHandler(90,()=>{if(!expanded)return false;dismiss();return true;});
    useEffect(()=>{if(!visible)setOpen(false);},[visible]);
    useEffect(()=>{setOpen(false);},[facing,activeId]);
    useLayoutEffect(()=>{
        if(!expanded)return;
        window.dispatchEvent(new Event('timestamp-picker-open'));
        // Limit the anchored list to available space above the trigger, not screen height.
        const updateSpace=()=>{
            const root=rootRef.current,list=listRef.current,frame=root?.closest('.viewfinder');
            if(!root||!frame||!list)return;
            list.style.maxHeight=Math.max(40,root.getBoundingClientRect().top-frame.getBoundingClientRect().top-14)+'px';
        };
        updateSpace();
        const observer=new ResizeObserver(updateSpace);
        if(rootRef.current)observer.observe(rootRef.current);
        const frame=rootRef.current?.closest('.viewfinder');
        if(frame)observer.observe(frame);
        listRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({preventScroll:true});
        const outside=(e:PointerEvent)=>{
            if(!rootRef.current?.contains(e.target as Node))setOpen(false);
        };
        document.addEventListener('pointerdown',outside,true);
        return ()=>{
            observer.disconnect();
            document.removeEventListener('pointerdown',outside,true);
            window.dispatchEvent(new Event('timestamp-picker-close'));
        };
    },[expanded]);
    if(lenses.length<2)return null;
    return <div ref={rootRef} className="camera-lens-picker" data-open={expanded}
        onPointerDown={e=>e.stopPropagation()} onPointerMove={e=>e.stopPropagation()} onPointerUp={e=>e.stopPropagation()} onPointerCancel={e=>e.stopPropagation()}>
        <button ref={triggerRef} type="button" className="camera-lens-select" aria-label="เลือกเลนส์กล้อง"
            title="เลือกเลนส์กล้อง" aria-expanded={expanded} aria-haspopup="true" aria-controls={expanded?menuId:undefined}
            data-active-camera={activeId??''} disabled={!enabled}
            onClick={()=>setOpen(v=>!v)}>
            <Camera className="ui-icon" aria-hidden="true"/><span>{title}</span><ChevronUp className="ui-icon lens-chevron" aria-hidden="true"/>
        </button>
        {expanded&&<div ref={listRef} id={menuId} className="camera-lens-dropdown" role="radiogroup" aria-label={'เลนส์'+side}
            onKeyDown={e=>{
                if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
                e.preventDefault();
                const items=Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button')??[]);
                const current=items.indexOf(document.activeElement as HTMLButtonElement);
                const next=e.key==='Home'?0:e.key==='End'?items.length-1:(current+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
                items[next]?.focus();
            }}>
            {lenses.map((lens,i)=>{
                const active=lens.id===activeId;
                return <button type="button" key={lens.id} role="radio" aria-checked={active}
                    data-camera-id={lens.id} className={'camera-lens-option'+(active?' active':'')}
                    onClick={()=>{dismiss();if(!active)onSelect(lens.id);}}>
                    <span className="camera-lens-name">{side} · เลนส์ {lens.opticalZoom?opticalTitle(lens.opticalZoom):i+1}</span>
                    {active&&<Check className="ui-icon camera-lens-check" aria-hidden="true"/>}
                </button>;
            })}
        </div>}
    </div>;
}
