import { useEffect, useRef, useState } from 'react';
import type { OverlayFontFamily } from '../../types';
import { ensureOverlayFontReady, getOverlayFontStack } from '../../lib/canvas';
import { importDeviceFont, listDeviceFonts, loadDeviceFont, supportsDeviceFonts, type DeviceFont } from '../../lib/deviceFonts';

type Props = { value: OverlayFontFamily; weight: number; onChange: (value: OverlayFontFamily) => void };
export default function OverlayFontPicker({ value, weight, onChange }: Props) {
    const [fonts, setFonts] = useState<DeviceFont[]>([]);
    const [listing, setListing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [ready, setReady] = useState(false);
    const mounted = useRef(false);
    const lock = useRef(false);
    const android = supportsDeviceFonts();
    useEffect(() => {
        mounted.current = true;
        if (android) {
            setListing(true);
            void listDeviceFonts().then(items => { if (mounted.current) setFonts(items); })
                .catch(() => { if (mounted.current) setMessage('ไม่สามารถอ่านรายการฟอนต์ระบบได้'); })
                .finally(() => { if (mounted.current) setListing(false); });
        }
        return () => { mounted.current = false; };
    }, [android]);
    useEffect(() => {
        let cancelled = false;
        setReady(false);
        void ensureOverlayFontReady(18, value, weight).then(() => {
            if (!cancelled) setReady(true);
        });
        return () => { cancelled = true; };
    }, [value, weight]);

    const select = async (next: OverlayFontFamily) => {
        if (lock.current) return;
        setMessage('');
        if (!next.startsWith('device:')) { onChange(next); return; }
        lock.current = true; setBusy(true);
        try {
            if (await loadDeviceFont(next)) { if (mounted.current) onChange(next); }
            else if (mounted.current) setMessage('ไม่สามารถใช้ฟอนต์นี้ได้ ค่าเดิมยังคงอยู่');
        } finally {
            lock.current = false;
            if (mounted.current) setBusy(false);
        }
    };
    const importFont = async () => {
        if (lock.current) return;
        lock.current = true; setBusy(true); setMessage('');
        try {
            const font = await importDeviceFont();
            if (!font || !mounted.current) return;
            setFonts(prev => [...prev.filter(f => f.id !== font.id), font].sort((a,b) => a.label.localeCompare(b.label)));
            const next: OverlayFontFamily = `device:${font.id}`;
            if (await loadDeviceFont(next)) { if (mounted.current) onChange(next); }
            else if (mounted.current) setMessage('เปิดฟอนต์นี้ไม่ได้ ค่าเดิมยังคงอยู่');
        } catch (error) {
            if (mounted.current) setMessage('นำเข้าฟอนต์ไม่สำเร็จ: ' + (error instanceof Error ? error.message : String(error)));
        } finally {
            lock.current = false;
            if (mounted.current) setBusy(false);
        }
    };
    const options = (source: DeviceFont['source']) => fonts.filter(f => f.source === source)
        .map(f => <option key={f.id} value={`device:${f.id}`}>{f.label}</option>);
    const missing = value.startsWith('device:') && !fonts.some(f => 'device:' + f.id === value);
    return <>
        <div className="settings-row">
            <label htmlFor="overlay-font-family">ฟอนต์ลายน้ำ</label>
            <select id="overlay-font-family" value={value} disabled={busy} onChange={e => void select(e.target.value as OverlayFontFamily)}>
                <option value="android-ui">Android UI (ค่าเริ่มต้นเดิม)</option>
                <option value="noto-thai-ui">Noto Sans Thai UI</option>
                <option value="noto-thai-looped-ui">Noto Sans Thai Looped UI</option>
                <option value="system-sans">ใช้ฟอนต์ตามระบบ</option>
                <option value="arialmt">ArialMT (iPhone)</option>
                <option value="legacy-serif">Serif</option>
                <option value="legacy-monospace">Monospace</option>
                {missing && <option value={value}>ฟอนต์ที่เลือกไว้</option>}
                {fonts.some(f=>f.source==='system') && <optgroup label="ฟอนต์จากระบบ Android">{options('system')}</optgroup>}
                {fonts.some(f=>f.source==='imported') && <optgroup label="ฟอนต์ที่นำเข้า">{options('imported')}</optgroup>}
            </select>
        </div>
        {value==="arialmt" && <p className="settings-note">ใช้ ArialMT จากเครื่องเมื่อเบราว์เซอร์รองรับ หากไม่มีจะใช้ Arial หรือฟอนต์สำรอง</p>}
        {android && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void importFont()}>เลือกไฟล์ฟอนต์ TTF / OTF</button>}
        {listing && <p className="settings-note">กำลังอ่านรายการฟอนต์ในเครื่อง…</p>}
        {busy && <p className="settings-note" role="status">กำลังโหลดฟอนต์…</p>}
        {message && <p className="settings-note" role="status">{message}</p>}
        {ready && missing && !listing && <p className="settings-note">หากฟอนต์นี้ไม่พร้อมใช้งาน ระบบจะแสดงฟอนต์เดิมของแอปแทนโดยไม่เปลี่ยนค่าที่เลือกไว้</p>}
        <p className="settings-note">ตัวอย่างฟอนต์ลายน้ำ · ไม่เปลี่ยนฟอนต์ส่วนติดต่อผู้ใช้</p>
        <div className="overlay-font-preview" style={{ fontFamily: getOverlayFontStack(value), fontWeight: weight, visibility: ready ? 'visible' : 'hidden' }}>
            02 ธ.ค. 2569 12:34:56<br/>ตัวอย่างข้อความภาษาไทย ABC 123
        </div>
    </>;
}
