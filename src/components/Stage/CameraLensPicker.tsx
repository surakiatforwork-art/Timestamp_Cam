import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, ChevronDown, X } from 'lucide-react';
import { useBackHandler } from '../../lib/backNavigation';
import type { CameraInput, CameraFacing } from '../../types';

type Props={inputs:CameraInput[];facing:CameraFacing;activeId:string|null;enabled:boolean;onSelect:(id:string)=>void};

export default function CameraLensPicker({inputs,facing,activeId,enabled,onSelect}:Props){
    // Unknown orientation must not be offered as a lens on either side.
    const lenses=inputs.filter(c=>c.facing===facing);
    const [open,setOpen]=useState(false);
    const triggerRef=useRef<HTMLButtonElement>(null);
    const sheetRef=useRef<HTMLDivElement>(null);
    const side=facing==='user'?'กล้องหน้า':'กล้องหลัง';
    const activeIndex=lenses.findIndex(c=>c.id===activeId);
    const title=activeIndex>=0?'เลนส์ '+(activeIndex+1):'เลือกเลนส์';
    const visible=enabled&&lenses.length>1;
    const dismiss=()=>{setOpen(false);triggerRef.current?.focus({preventScroll:true});};
    useBackHandler(90,()=>{if(!open)return false;dismiss();return true;});
    useEffect(()=>{if(!visible)setOpen(false);},[visible]);
    useEffect(()=>{setOpen(false);},[facing,activeId]);
    useLayoutEffect(()=>{
        if(!open||!visible)return;
        window.dispatchEvent(new Event('timestamp-picker-open'));
        sheetRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({preventScroll:true});
        return ()=>{window.dispatchEvent(new Event('timestamp-picker-close'));};
    },[open,visible]);
    if(lenses.length<2)return null;
    return <>
        <button ref={triggerRef} type="button" className="camera-lens-select" aria-label="เลือกเลนส์กล้อง"
            title="เลือกเลนส์กล้อง" aria-expanded={open&&visible} aria-haspopup="dialog"
            data-active-camera={activeId??''} disabled={!enabled}
            onClick={()=>setOpen(v=>!v)}>
            <Camera className="ui-icon" aria-hidden="true"/><span>{title}</span><ChevronDown className="ui-icon lens-chevron" aria-hidden="true"/>
        </button>
        {open&&visible&&createPortal(
            <div className="camera-lens-backdrop" onPointerDown={e=>e.stopPropagation()} onPointerMove={e=>e.stopPropagation()} onPointerUp={e=>e.stopPropagation()} onClick={dismiss}>
                <div ref={sheetRef} className="camera-lens-sheet" role="dialog" aria-modal="true" aria-label={'เลือกเลนส์'+side}
                    onClick={e=>e.stopPropagation()} onKeyDown={e=>{
                        if(e.key!=='Tab')return;
                        const items=Array.from(sheetRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]);
                        if(!items.length)return;
                        if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items[items.length-1]?.focus();}
                        else if(!e.shiftKey&&document.activeElement===items[items.length-1]){e.preventDefault();items[0].focus();}
                    }}>
                    <div className="camera-lens-grip" aria-hidden="true"><span/></div>
                    <div className="camera-lens-header"><div><strong>เลือกเลนส์</strong><small>{side} · {lenses.length} ตัวเลือก</small></div>
                        <button type="button" className="icon-btn" aria-label="ปิดตัวเลือกเลนส์" onClick={dismiss}><X className="ui-icon"/></button>
                    </div>
                    <div role="radiogroup" aria-label={'เลนส์'+side} className="camera-lens-options">
                        {lenses.map((lens,i)=>{
                            const active=lens.id===activeId;
                            return <button type="button" key={lens.id} role="radio" aria-checked={active}
                                data-camera-id={lens.id} className={'camera-lens-option'+(active?' active':'')}
                                onClick={()=>{dismiss();if(!active)onSelect(lens.id);}}>
                                <span className="camera-lens-icon"><Camera className="ui-icon" aria-hidden="true"/></span>
                                <span className="camera-lens-name"><strong>{side} · เลนส์ {i+1}</strong><small>{lens.label}</small></span>
                                {active&&<Check className="ui-icon camera-lens-check" aria-hidden="true"/>}
                            </button>;
                        })}
                    </div>
                </div>
            </div>,document.body)}
    </>;
}
