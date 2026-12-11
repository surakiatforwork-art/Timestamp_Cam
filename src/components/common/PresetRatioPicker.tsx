import {useState} from 'react';
import {RATIOS,selectedRatio,sizeForRatio,type Size,type Orientation} from '../../lib/presetRatio';
export default function PresetRatioPicker({size,orientation,onChange}:{size:Size;orientation:Orientation;onChange:(size:Size,orientation:Orientation)=>void}){
    const current=selectedRatio(size);
    const [custom,setCustom]=useState(!RATIOS.some(r=>r===current));
    const [draft,setDraft]=useState(current);
    const [error,setError]=useState(false);
    const apply=(ratio:string,next:Orientation)=>{
        const result=sizeForRatio(ratio,next,size);
        if(!result){setError(true);return;}
        setError(false);onChange(result,next);
    };
    return <>
        <div className="settings-row"><label htmlFor="preset-orientation">แนวภาพ</label>
            <select id="preset-orientation" value={orientation} onChange={e=>{
                const next=e.target.value as Orientation;
                onChange(next==='landscape'?{w:Math.max(size.w,size.h),h:Math.min(size.w,size.h)}:{w:Math.min(size.w,size.h),h:Math.max(size.w,size.h)},next);
            }}><option value="portrait">แนวตั้ง (Portrait)</option><option value="landscape">แนวนอน (Landscape)</option></select>
        </div>
        <div className="settings-row"><label htmlFor="preset-ratio">อัตราส่วน</label>
            <select id="preset-ratio" value={custom?'custom':current} onChange={e=>{
                const v=e.target.value;setCustom(v==='custom');setError(false);
                if(v==='custom'){setDraft(current);return;}
                setDraft(v);apply(v,orientation);
            }}>
                {RATIOS.map(r=><option key={r} value={r}>{r}</option>)}
                <option value="custom">กำหนดเอง</option>
            </select>
        </div>
        {custom&&<div className="settings-row"><label htmlFor="preset-ratio-custom">อัตราส่วนที่ต้องการ</label>
            <div style={{display:'flex',gap:'.5rem',minWidth:0,flexWrap:'wrap'}}>
                <input id="preset-ratio-custom" value={draft} placeholder="เช่น 7:5" onChange={e=>{setDraft(e.target.value);setError(false);}} style={{minWidth:0,maxWidth:'8rem'}}/>
                <button type="button" className="btn btn-secondary" onClick={()=>apply(draft,orientation)}>ใช้</button>
            </div>
        </div>}
        {error&&<p role="alert" className="settings-note">กรอกอัตราส่วน เช่น 7:5 (ตัวเลข 0–100 มากกว่า 0 และไม่เกิน 10:1)</p>}
        <p className="settings-note">ขนาดภาพผลลัพธ์ {size.w} × {size.h} · คงความยาวด้านยาวเดิมโดยประมาณ</p>
    </>;
}
