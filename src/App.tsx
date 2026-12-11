import './App.css';
import { useEffect, type CSSProperties } from 'react';
import { Capacitor } from '@capacitor/core';
import { useLocationTracker } from './lib/liveLocation';
import { setCameraKeepScreenOn } from './lib/deviceFeedback';
import { handleBack, useBackHandler } from './lib/backNavigation';
import ConfirmDialog from './components/common/ConfirmDialog';
import { useApp } from './context/AppContext';
import Topbar from './components/Topbar/Topbar';
import Stage from './components/Stage/Stage';
import BottomControls from './components/BottomControls/BottomControls';
import Toast from './components/common/Toast';
import PreviewModal from './components/modals/PreviewModal';
import SettingsModal from './components/modals/SettingsModal';
import MapModal from './components/modals/MapModal';
import TrashModal from './components/modals/TrashModal';
import DownloadProgressModal from './components/common/DownloadProgressModal';
import TrashReminder from './components/common/TrashReminder';
import SharedImageImport from './components/common/SharedImageImport';

function App() {
    const { state, retryPhotoStorage } = useApp();
    useLocationTracker(state.settings);
    const keepScreen=state.storageStatus==='ready'&&state.cameraOn&&(state.cameraStatus==='ready'||state.cameraStatus==='starting');
    useEffect(()=>{
        const update=()=>setCameraKeepScreenOn(keepScreen&&!document.hidden);
        const pause=()=>setCameraKeepScreenOn(false);
        update();
        document.addEventListener('visibilitychange',update);
        window.addEventListener('native-app-pause',pause);
        window.addEventListener('native-app-resume',update);
        return()=>{document.removeEventListener('visibilitychange',update);window.removeEventListener('native-app-pause',pause);window.removeEventListener('native-app-resume',update);pause();};
    },[keepScreen]);

    useBackHandler(80,()=>state.storageStatus!=='ready' || !!state.downloadProgress || !!state.importProgress);
    useEffect(()=>{
        const appWindow=window as Window & {timestampHandleBack?:()=>boolean};
        appWindow.timestampHandleBack=handleBack;
        const escape=(event:KeyboardEvent)=>{
            if(event.key==='Escape' && !event.defaultPrevented && handleBack()) {event.preventDefault();event.stopPropagation();}
        };
        const native=()=>handleBack();
        window.addEventListener('keydown',escape);
        window.addEventListener('native-app-back',native);
        return ()=>{delete appWindow.timestampHandleBack;window.removeEventListener('keydown',escape);window.removeEventListener('native-app-back',native);};
    },[]);
    if (state.storageStatus !== 'ready') {
        return (
            <div className="app">
                <div className="download-progress-backdrop" role="dialog" aria-modal="true" aria-labelledby="storage-title">
                    <div className="download-progress-dialog">
                        {state.storageStatus === 'loading' ? (
                            <>
                                <span className="loading-spinner large" aria-hidden="true" />
                                <strong id="storage-title">กำลังเปิดคลังภาพ</strong>
                            </>
                        ) : (
                            <>
                                <strong id="storage-title">เปิดคลังภาพไม่สำเร็จ</strong>
                                <p>ยังอ่านข้อมูลภาพไม่ได้ กรุณาลองอีกครั้งและตรวจสอบพื้นที่ว่างในเครื่อง</p>
                                <button className="btn btn-primary" onClick={retryPhotoStorage}>ลองอีกครั้ง</button>
                            </>
                        )}
                    </div>
                </div>
            </div>
        );
    }

    const adaptivePreset = !Capacitor.isNativePlatform();
    const ratio = state.settings.outputMode === 'preset' ? state.settings.presetSize.w / state.settings.presetSize.h : 3/4;
    return (
        <div className={adaptivePreset ? 'app web-preset-layout' : 'app'} style={adaptivePreset ? {'--capture-ratio': ratio} as CSSProperties : undefined}>
            <Topbar />
            <Stage />
            <BottomControls />
            <SharedImageImport />

            <Toast />
            <ConfirmDialog />
            <DownloadProgressModal />
            <TrashReminder />

            {state.activeModal === 'preview' && <PreviewModal />}
            {state.activeModal === 'settings' && <SettingsModal />}
            {state.activeModal === 'map' && <MapModal />}
            {state.activeModal === 'trash' && <TrashModal />}
        </div>
    );
}

export default App;
