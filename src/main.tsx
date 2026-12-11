import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './App.css';
import { setupErrorHandlers } from './lib/logger';
import { migrateCvsWeb } from './lib/cvsMigration';
setupErrorHandlers();
const root=createRoot(document.getElementById('root')!);
async function boot(){
    root.render(<div className="download-progress-backdrop"><div className="download-progress-dialog"><span className="loading-spinner large"/><strong>กำลังเปิดคลังภาพ</strong><p>กำลังตรวจข้อมูลเดิมในเครื่อง</p></div></div>);
    try{
        await migrateCvsWeb();
        const [{AppProvider},{default:App}]=await Promise.all([import('./context/AppContext'),import('./App')]);
        root.render(<StrictMode><AppProvider><App/></AppProvider></StrictMode>);
    }catch(error){
        console.error('CVS migration failed',error);
        root.render(<div className="download-progress-backdrop" role="alert"><div className="download-progress-dialog"><strong>เปิดคลังภาพไม่สำเร็จ</strong><p>ภาพเดิมยังไม่ถูกลบ ตรวจสอบพื้นที่ว่างและสิทธิ์จัดเก็บ แล้วลองใหม่</p><button className="btn btn-primary" onClick={()=>location.reload()}>ลองอีกครั้ง</button></div></div>);
    }
}
void boot();
