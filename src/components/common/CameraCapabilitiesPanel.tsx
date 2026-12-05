import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { Camera, Check, ChevronDown, ChevronRight, Gauge, Image, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { equivalentFocalLength, lensLabel, refreshCapabilities, useCameraCapabilities } from '../../lib/cameraCapabilities';
import { useBackHandler } from '../../lib/backNavigation';
import { GESTURE_COUNTDOWN_MIN,GESTURE_COUNTDOWN_MAX,GESTURE_COUNTDOWN_STEP,normalizeGestureCountdown,GESTURE_HOLD_MIN,GESTURE_HOLD_MAX,GESTURE_HOLD_STEP,normalizeGestureHold } from '../../lib/settings';

const modes = [
    {value:'instant' as const, title:'ถ่ายทันที', description:'เก็บภาพจากพรีวิว เน้นจับจังหวะและบันทึกรวดเร็ว', icon:Gauge},
    {value:'quality' as const, title:'ความละเอียดสูง', description:'ถ่ายตามความละเอียดของเซนเซอร์ อาจใช้เวลานานขึ้นตามสภาพแสง', icon:Image},
];

export default function CameraCapabilitiesPanel(){
    const {state,dispatch}=useApp();
    const {status,inventory}=useCameraCapabilities();
    const [picker,setPicker]=useState(false);
    const trigger=useRef<HTMLButtonElement>(null);
    const firstOption=useRef<HTMLButtonElement>(null);
    const ios=Capacitor.getPlatform()==='ios';
    const android=Capacitor.isNativePlatform();
    const native=android&&state.settings.cameraEngine==='native';
    const selected=modes.find(m=>m.value===state.settings.nativeCaptureMode)??modes[0];
    const list=inventory?[...inventory.cameras,...inventory.physical]:[];
    const close=()=>setPicker(false);
    useBackHandler(95,()=>{if(!picker)return false;close();return true;});
    useEffect(()=>{void refreshCapabilities();},[]);
    useEffect(()=>{if(!native)setPicker(false);},[native]);
    useLayoutEffect(()=>{if(!picker)return;firstOption.current?.focus({preventScroll:true});return()=>trigger.current?.focus({preventScroll:true});},[picker]);
    return <section className="settings-section camera-capabilities-panel">
        <h3><Camera className="ui-icon" aria-hidden="true"/> กล้องและเลนส์</h3>
        <div className="camera-engine-summary">
            <div className="camera-setting-symbol"><ShieldCheck size={22}/></div>
            <div className="camera-setting-copy">
                <strong>{native?(ios?'AVFoundation':'CameraX'):'WebView'}</strong>
                <small>{native?'ระบบกล้องหลัก':'ระบบกล้องที่รองรับอุปกรณ์ทั่วไป'}</small>
            </div>
            <span className={'camera-engine-state'+(state.cameraStatus==='ready'?' ready':'')}>{state.cameraStatus==='ready'?'พร้อมใช้':state.cameraStatus==='starting'?'กำลังเปิด':'ไม่ได้เปิดกล้อง'}</span>
        </div>
        {android&&<>
            <div className="settings-row camera-engine-toggle">
                <label htmlFor="camera-engine-toggle">{ios?'AVFoundation':'CameraX'}</label>
                <button id="camera-engine-toggle" type="button" className={'camera-switch'+(native?' on':'')} role="switch" aria-checked={native} aria-label={ios?"AVFoundation":"ใช้ CameraX"} onClick={()=>dispatch({type:'SET_SETTINGS',payload:{cameraEngine:native?'webview':'native'}})}><span/></button>
            </div>
            <p className="settings-note">{ios?"หาก AVFoundation เปิดกล้องไม่ได้ แอปจะเปลี่ยนเป็น WebView อัตโนมัติ":"หาก CameraX เปิดกล้องไม่ได้ แอปจะเปลี่ยนเป็น WebView อัตโนมัติ"}</p>
        </>}
        {native&&<button ref={trigger} type="button" className="camera-mode-trigger" aria-haspopup="dialog" aria-expanded={picker} onClick={()=>setPicker(true)}>
            <span className="camera-setting-copy"><small>โหมดถ่ายภาพ</small><strong>{selected.title}</strong></span><ChevronRight size={18}/>
        </button>}
        {native&&<>
            <div className="settings-row camera-engine-toggle">
                <label htmlFor="gesture-recognition-toggle">ถ่ายด้วยท่าทางมือ</label>
                <button id="gesture-recognition-toggle" type="button" className={'camera-switch'+(state.settings.gestureRecognitionEnabled?' on':'')} role="switch" aria-checked={state.settings.gestureRecognitionEnabled} onClick={()=>dispatch({type:'SET_SETTINGS',payload:{gestureRecognitionEnabled:!state.settings.gestureRecognitionEnabled}})}><span/></button>
            </div>
            {state.settings.gestureRecognitionEnabled&&<>
                <div className="gesture-confidence-setting">
                    <div className="gesture-confidence-heading">
                        <label htmlFor="gesture-confidence-slider" className="camera-setting-copy"><strong>ความมั่นใจขั้นต่ำ</strong><small>ค่าขั้นต่ำที่ AI ใช้ยืนยันท่ามือ</small></label>
                        <strong className="gesture-confidence-value">{state.settings.gestureConfidencePercent}%</strong>
                    </div>
                    <input id="gesture-confidence-slider" type="range" min={20} max={90} step={1} value={state.settings.gestureConfidencePercent} aria-valuetext={state.settings.gestureConfidencePercent+'%'} onChange={e=>dispatch({type:'SET_SETTINGS',payload:{gestureConfidencePercent:Number(e.target.value)}})}/>
                    <div className="gesture-confidence-limits"><span>20% · ไว</span><span>90% · เข้มงวด</span></div>
                    <p className="settings-note">ค่าต่ำตรวจจับง่ายขึ้น แต่อาจลั่นชัตเตอร์ผิดพลาด</p>
                </div>
                <div className="gesture-confidence-setting">
                    <div className="gesture-confidence-heading">
                        <label htmlFor="gesture-hold-slider" className="camera-setting-copy"><strong>เวลายืนยันท่ามือ</strong><small>ระยะเวลาค้างท่าก่อนเริ่มนับถอยหลัง</small></label>
                        <strong className="gesture-confidence-value">{state.settings.gestureHoldMs} ms</strong>
                    </div>
                    <input id="gesture-hold-slider" type="range" min={GESTURE_HOLD_MIN} max={GESTURE_HOLD_MAX} step={GESTURE_HOLD_STEP} value={state.settings.gestureHoldMs} aria-valuetext={state.settings.gestureHoldMs+' ms'} onChange={e=>dispatch({type:'SET_SETTINGS',payload:{gestureHoldMs:normalizeGestureHold(Number(e.target.value))}})}/>
                    <div className="gesture-confidence-limits"><span>200 ms</span><span>1,000 ms</span></div>
                </div>
                <div className="gesture-delay-setting">
                    <div className="gesture-delay-heading">
                    <label htmlFor="gesture-countdown-slider" className="camera-setting-copy"><strong>นับถอยหลังยืนยันมือ</strong><small>เวลาเตรียมตัวก่อนถ่าย</small></label>
                    <div className="gesture-delay-stepper">
                        <button type="button" className="btn btn-secondary" aria-label="ลดเวลา" disabled={state.settings.gestureCountdownSeconds<=GESTURE_COUNTDOWN_MIN} onClick={()=>dispatch({type:'SET_SETTINGS',payload:{gestureCountdownSeconds:normalizeGestureCountdown(state.settings.gestureCountdownSeconds-GESTURE_COUNTDOWN_STEP)}})}>-</button>
                        <span>{state.settings.gestureCountdownSeconds.toFixed(2)} วิ</span>
                        <button type="button" className="btn btn-secondary" aria-label="เพิ่มเวลา" disabled={state.settings.gestureCountdownSeconds>=GESTURE_COUNTDOWN_MAX} onClick={()=>dispatch({type:'SET_SETTINGS',payload:{gestureCountdownSeconds:normalizeGestureCountdown(state.settings.gestureCountdownSeconds+GESTURE_COUNTDOWN_STEP)}})}>+</button>
                    </div>
                    </div>
                    <input id="gesture-countdown-slider" type="range" min={GESTURE_COUNTDOWN_MIN} max={GESTURE_COUNTDOWN_MAX} step={GESTURE_COUNTDOWN_STEP} value={state.settings.gestureCountdownSeconds} aria-valuetext={state.settings.gestureCountdownSeconds.toFixed(2)+' วินาที'} onChange={e=>dispatch({type:'SET_SETTINGS',payload:{gestureCountdownSeconds:normalizeGestureCountdown(Number(e.target.value))}})}/>
                    <div className="gesture-confidence-limits"><span>1.00 วิ</span><span>3.00 วิ</span></div>
                </div>
                <p className="settings-note">{ios?"แบมือค้างไว้":"แบมือ ชูสองนิ้ว หรือชูนิ้วโป้ง ค้างไว้"} {(state.settings.gestureHoldMs/1000).toFixed(2)} วินาที แล้วเริ่มนับถอยหลัง</p>
                <p className="settings-note">{ios?"นำมือออกจากกล้องหรือหยุดแบมือก่อนถ่ายอีกครั้ง":"ถ่ายซ้ำได้โดยกำมือค้างไว้ชั่วครู่ แล้วทำท่าถ่ายอีกครั้ง โดยไม่ต้องเอามือออกจากกล้อง"}</p>
            </>}
        </>}
        <details className="camera-info-details">
            <summary><span>ข้อมูลกล้องและเลนส์</span><span className="camera-info-count">{state.cameraDevices.length || '–'} เลนส์ <ChevronDown size={15}/></span></summary>
            <div className="camera-info-body">
                <p className="settings-note">เลนส์ที่เปิดได้ {state.cameraDevices.length} รายการ</p>
                {inventory&&<>
                    <p className="settings-note">กล้องที่อุปกรณ์รายงาน {inventory.publicIds.length} · กล้องย่อย {inventory.physical.length}</p>
                    {inventory.warnings.length>0&&<p className="settings-note">อุปกรณ์รายงานข้อมูลบางส่วนไม่ครบ</p>}
                    <div className="camera-capability-list">
                        {list.map(c=>{
                            const eq=equivalentFocalLength(c);
                            const largest=c.jpegSizes.reduce((best,s)=>s[0]*s[1]>best[0]*best[1]?s:best,[0,0]);
                            const fps=c.fpsRanges.reduce((best,r)=>Math.max(best,r[1]),0);
                            const active=state.cameraDevices.some(d=>d.nativeId===c.id&&d.id===state.activeCameraId);
                            return <div className="camera-capability-item" key={(c.parentId??'public')+'/'+c.id}>
                                <strong>{c.facing==='user'?'กล้องหน้า':'กล้องหลัง'} · {lensLabel(c)} {active?' · ใช้งานอยู่':''}</strong>
                                <small>ID {c.id}{c.parentId!=null?' · กล้องย่อยของ '+c.parentId:''}</small>
                                <small>{eq!=null?eq.toFixed(1)+' มม. (เทียบเท่า) · ':''}{c.flash?'มีแฟลช':'ไม่มีแฟลช'}</small>
                                <small>{largest[0]>0?largest.join(' × ')+' px · ':''}{fps>0?'AE สูงสุด '+fps+' FPS':''}</small>
                            </div>;
                        })}
                    </div>
                </>}
                {status==='loading'&&<p className="settings-note" role="status">กำลังอ่านข้อมูลกล้อง…</p>}
                {status==='error'&&<p className="settings-note" role="status">อ่านข้อมูลกล้องไม่ได้</p>}
                {android&&<button type="button" className="btn btn-secondary camera-rescan" disabled={status==='loading'} onClick={()=>void refreshCapabilities(true)}><RefreshCw className="ui-icon"/> ตรวจสอบกล้องใหม่</button>}
            </div>
        </details>
        {picker&&native&&createPortal(<div className="confirm-backdrop camera-mode-backdrop" onClick={close}>
            <div className="confirm-card camera-mode-card" role="dialog" aria-modal="true" aria-labelledby="capture-mode-title" onClick={e=>e.stopPropagation()} onKeyDown={e=>{
                if(e.key==='Tab'){const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'));const i=buttons.indexOf(document.activeElement as HTMLButtonElement);e.preventDefault();buttons[(i+(e.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus();}
            }}>
                <div className="camera-mode-heading"><h2 id="capture-mode-title">โหมดถ่ายภาพ</h2><button className="icon-btn" aria-label="ปิด" onClick={close}><X size={18}/></button></div>
                <div className="camera-mode-options" role="radiogroup" aria-label="โหมดถ่ายภาพ">
                    {modes.map((m,i)=><button ref={i===0?firstOption:undefined} key={m.value} type="button" role="radio" aria-checked={selected.value===m.value} className={'camera-mode-option'+(selected.value===m.value?' selected':'')} onClick={()=>{dispatch({type:'SET_SETTINGS',payload:{nativeCaptureMode:m.value}});close();}}>
                        <span className="camera-setting-symbol"><m.icon size={21}/></span><span className="camera-setting-copy"><strong>{m.title}</strong><small>{m.description}</small></span>{selected.value===m.value&&<Check className="camera-mode-check" size={18}/>}
                    </button>)}
                </div>
                <button className="btn btn-secondary camera-mode-cancel" onClick={close}>ยกเลิก</button>
            </div>
        </div>,document.body)}
    </section>;
}
