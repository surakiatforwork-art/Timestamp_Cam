import { useEffect } from 'react';
import { CameraIcon, RefreshCw } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { equivalentFocalLength, lensLabel, nativeCandidate, refreshCapabilities, useCameraCapabilities } from '../../lib/cameraCapabilities';

export default function CameraCapabilitiesPanel(){
    const {state}=useApp();
    const {status,inventory}=useCameraCapabilities();
    useEffect(()=>{void refreshCapabilities();},[]);
    const candidate=nativeCandidate(inventory,state.cameraDevices);
    const list=inventory?[...inventory.cameras,...inventory.physical]:[];
    return <section className="settings-section camera-capabilities-panel">
        <h3><CameraIcon className="ui-icon" aria-hidden="true"/> กล้องและเลนส์</h3>
        <div className="settings-row"><label>ระบบกล้องที่ใช้งาน</label><strong>WebView</strong></div>
        <div className="settings-row"><label>กล้องที่ WebView พบ</label><strong>{state.cameraDevices.length || '–'}</strong></div>
        {inventory&&<>
            <div className="settings-row"><label>Camera2 ที่เปิดเผย</label><strong>{inventory.publicIds.length}</strong></div>
            <div className="settings-row"><label>กล้องย่อยที่รายงาน</label><strong>{inventory.physical.length}</strong></div>
            <p className="settings-note" role="status">{candidate?'พบความสามารถเพิ่มเติมที่ควรทดสอบกับ Native Engine ก่อนเปิดใช้งาน':'ยังไม่ยืนยันว่ามีเลนส์เพิ่มเติมสำหรับ Native Engine'}</p>
            {inventory.warnings.length>0&&<p className="settings-note">ข้อมูลกล้องบางตัวไม่สมบูรณ์ จึงยังไม่แนะนำให้สลับระบบกล้อง</p>}
            <div className="camera-capability-list">
                {list.map(c=>{
                    const eq=equivalentFocalLength(c);
                    const largest=c.jpegSizes.reduce((best,s)=>s[0]*s[1]>best[0]*best[1]?s:best,[0,0]);
                    const fps=c.fpsRanges.reduce((best,r)=>Math.max(best,r[1]),0);
                    return <div className="camera-capability-item" key={(c.parentId??'public')+'/'+c.id}>
                        <strong>{lensLabel(c)} · ID {c.id}</strong>
                        <small>{c.parentId!=null?'กล้องย่อยของ '+c.parentId+' (ยังไม่ยืนยันการเปิดใช้แยก)':'Camera2 metadata · ยังไม่ยืนยันการเปิดกล้อง'}</small>
                        <small>{eq!=null?'ระยะเทียบเท่า ≈ '+eq.toFixed(1)+' มม. · ':''}{c.zoomMin!=null&&c.zoomMax!=null?'ช่วงซูม '+c.zoomMin+'–'+c.zoomMax+'× · ':''}{c.flash?'มีแฟลช':'ไม่มีแฟลช'}</small>
                        <small>{largest[0]>0?'JPEG สูงสุด '+largest.join(' × ')+' · ':''}{fps>0?'AE สูงสุด '+fps+' FPS (ค่าที่รายงาน)':''}</small>
                    </div>;
                })}
            </div>
            <p className="settings-note">{inventory.cached?'ใช้ข้อมูลที่บันทึกไว้':'ตรวจจากอุปกรณ์แล้ว'} · การตรวจนี้ไม่เปิดกล้องเพิ่ม</p>
        </>}
        {status==='loading'&&<p className="settings-note" role="status">กำลังตรวจสอบความสามารถของกล้อง…</p>}
        {status==='error'&&<p className="settings-note" role="status">ตรวจข้อมูลกล้องไม่ได้ กรุณาตรวจสิทธิ์กล้องแล้วลองอีกครั้ง</p>}
        {status==='unsupported'&&<p className="settings-note">ตรวจ Camera2 ได้บน Android เท่านั้น</p>}
        <button type="button" className="btn btn-secondary" disabled={status==='loading'||status==='unsupported'} onClick={()=>void refreshCapabilities(true)}><RefreshCw className="ui-icon"/> ตรวจสอบกล้องใหม่</button>
        <p className="settings-note">ตัวเลือกบนหน้าถ่ายภาพแสดงเฉพาะกล้องที่ WebView เปิดใช้ได้ ไม่ใช้ช่วงซูมดิจิทัลแทนเลนส์จริง</p>
    </section>;
}
