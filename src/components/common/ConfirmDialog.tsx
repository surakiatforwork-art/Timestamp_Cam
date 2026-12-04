import { useSyncExternalStore, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TriangleAlert, Trash2, Info, Check, Download } from 'lucide-react';
import { useBackHandler } from '../../lib/backNavigation';
import type { ExportMode } from '../../types';

type Options = { title: string; message: string; action?: string; danger?: boolean; kind?: 'trash' | 'warning' };
type DownloadOptions = { count:number; format:'jpeg'|'png'; autoTrash:boolean };
type Pending = ({type:'confirm';resolve:(accepted:boolean)=>void}&Options)|({type:'download';resolve:(mode:ExportMode|null)=>void}&DownloadOptions);
let current: Pending | null = null;
const listeners = new Set<()=>void>();
const notify = () => listeners.forEach(listener=>listener());
const subscribe = (listener:()=>void) => {listeners.add(listener);return ()=>{listeners.delete(listener);};};
const snapshot = () => current;

export function confirmAction(options:Options):Promise<boolean> {
    if (current) return Promise.resolve(false);
    return new Promise(resolve=>{current={...options,type:'confirm',resolve};notify();});
}
export function chooseDownloadMode(options:DownloadOptions):Promise<ExportMode|null>{
    if(current||options.count<1)return Promise.resolve(null);
    return new Promise(resolve=>{current={...options,type:'download',resolve};notify();});
}
export function isConfirmOpen():boolean { return current!==null; }
export function useConfirmOpen():boolean {return useSyncExternalStore(subscribe,snapshot,snapshot)!==null;}
function finish(accepted:boolean,mode:ExportMode='stamp') {
    const pending=current;
    if(!pending)return;
    current=null;notify();
    if(pending.type==='download')pending.resolve(accepted?mode:null);
    else pending.resolve(accepted);
}
function Sample({stamp}:{stamp:boolean}){
    return <svg className="download-mode-sample" viewBox="0 0 108 84" aria-hidden="true">
        <rect width="108" height="84" fill="#9bb5bd"/>
        <circle cx="86" cy="19" r="10" fill="#f1d7a3"/>
        <path d="M0 64L28 22L56 62L82 32L108 66V84H0Z" fill="#647d70"/>
        <path d="M0 71L28 54L60 76L92 58L108 70V84H0" fill="#355746"/>
        {stamp&&<g fill="#fff" fontSize="5" textAnchor="end"><text x="104" y="9">04/12/2026 10:37</text><text x="104" y="16">GMT+07:00</text><text x="104" y="23">Timestamp</text></g>}
    </svg>;
}
export default function ConfirmDialog() {
    const pending=useSyncExternalStore(subscribe,snapshot,snapshot);
    const cancelRef=useRef<HTMLButtonElement>(null);
    const actionRef=useRef<HTMLButtonElement>(null);
    const [mode,setMode]=useState<ExportMode>('stamp');
    useBackHandler(100,()=>{if(!current)return false;finish(false);return true;});
    useLayoutEffect(()=>{
        if(!pending)return;
        setMode('stamp');
        const previous=document.activeElement as HTMLElement|null;
        cancelRef.current?.focus({preventScroll:true});
        return ()=>{if(previous?.isConnected)previous.focus({preventScroll:true});};
    },[pending]);
    if(!pending)return null;
    if(pending.type==='download')return createPortal(
        <div className="confirm-backdrop" onClick={()=>finish(false)}>
            <div className="confirm-card download-mode-card" role="dialog" aria-modal="true" aria-labelledby="download-mode-title" aria-describedby="download-mode-message" onClick={e=>e.stopPropagation()} onKeyDown={e=>{
                if(e.key==='Tab'){const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'));const i=buttons.indexOf(document.activeElement as HTMLButtonElement);e.preventDefault();buttons[(i+(e.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus();}
                if(e.key==='ArrowUp'||e.key==='ArrowDown'){if((e.target as HTMLElement).getAttribute('role')!=='radio')return;e.preventDefault();const next=mode==='stamp'?'raw':'stamp';setMode(next);e.currentTarget.querySelector<HTMLButtonElement>('[data-mode="'+next+'"]')?.focus();}
            }}>
                <div className="camera-mode-heading"><h2 id="download-mode-title">ดาวน์โหลดภาพ</h2></div>
                <p id="download-mode-message">เลือกรูปแบบภาพที่ต้องการบันทึกลงเครื่อง</p>
                <div className="camera-mode-options download-mode-options" role="radiogroup" aria-label="รูปแบบภาพ">
                    {([{value:'stamp',title:'ภาพพร้อม Timestamp',description:'วันเวลา ตำแหน่ง และข้อความตามที่ตั้งค่า'},{value:'raw',title:'ภาพต้นฉบับ (RAW)',description:'ไม่มีลายน้ำวันเวลา ตำแหน่ง หรือข้อความ'}] as const).map(item=>
                        <button type="button" key={item.value} role="radio" data-mode={item.value} aria-checked={mode===item.value} className={'camera-mode-option download-mode-option'+(mode===item.value?' selected':'')} onClick={()=>setMode(item.value)}>
                            <Sample stamp={item.value==='stamp'}/><span className="camera-setting-copy"><strong>{item.title}</strong><small>{item.description}</small></span><span className="download-mode-choice">{mode===item.value&&<Check size={17}/>}</span>
                        </button>)}
                </div>
                <div className="download-mode-summary"><span>จำนวนภาพ <strong>{pending.count} รูป</strong></span><span>ไฟล์ <strong>{pending.format.toUpperCase()}</strong></span></div>
                {pending.autoTrash&&<p className="download-mode-note"><Info size={15}/> ภาพที่บันทึกสำเร็จจะถูกย้ายไปถังขยะตามการตั้งค่า</p>}
                <div className="confirm-actions download-mode-actions">
                    <button ref={cancelRef} className="btn btn-secondary" onClick={()=>finish(false)}>ยกเลิก</button>
                    <button ref={actionRef} className="btn btn-primary" onClick={()=>finish(true,mode)}><Download className="ui-icon"/> ดาวน์โหลด {pending.count} รูป</button>
                </div>
            </div>
        </div>,document.body);
    const Icon=pending.kind==='trash'?Trash2:pending.danger||pending.kind==='warning'?TriangleAlert:Info;
    return createPortal(
        <div className="confirm-backdrop" onClick={()=>finish(false)}>
            <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"
                onClick={e=>e.stopPropagation()} onKeyDown={e=>{
                    if(e.key==='Tab'){e.preventDefault();(document.activeElement===cancelRef.current?actionRef:cancelRef).current?.focus();}
                }}>
                <div className={'confirm-symbol '+(pending.danger?'danger':'')}><Icon aria-hidden="true"/></div>
                <h2 id="confirm-title">{pending.title}</h2>
                <p id="confirm-message">{pending.message}</p>
                <div className="confirm-actions">
                    <button ref={cancelRef} className="btn btn-secondary" onClick={()=>finish(false)}>ยกเลิก</button>
                    <button ref={actionRef} className={'btn '+(pending.danger?'btn-danger':'btn-primary')} onClick={()=>finish(true)}>{pending.action??'ยืนยัน'}</button>
                </div>
            </div>
        </div>,document.body
    );
}
