package com.example.timestamp;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.*;
import android.media.ExifInterface;
import android.os.*;
import android.util.*;
import android.view.*;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.camera.core.*;
import androidx.camera.core.resolutionselector.*;
import androidx.camera.camera2.interop.Camera2CameraInfo;
import androidx.camera.camera2.interop.Camera2Interop;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CaptureRequest;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.lifecycle.LifecycleOwner;
import androidx.lifecycle.Observer;
import com.google.common.util.concurrent.ListenableFuture;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;

@CapacitorPlugin(name="NativeCamera")
public final class NativeCameraPlugin extends Plugin {
    private static final String TAG="TimestampCameraX";
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private ProcessCameraProvider provider;
    private ListenableFuture<ProcessCameraProvider> providerFuture;
    private FrameLayout host;
    private PreviewView previewView;
    private Preview preview;
    private ImageCapture imageCapture;
    private final ExecutorService gestureExecutor=Executors.newSingleThreadExecutor();
    private ImageAnalysis gestureAnalysis;
    private HandGestureEngine gestureEngine;
    private volatile boolean gestureActive=false;
    private volatile int gestureConfidencePercent=GestureGate.DEFAULT_CONFIDENCE_PERCENT;
    private volatile int gestureHoldMs=GestureGate.DEFAULT_HOLD_MS;
    private boolean gestureRequested=false,gestureFailed=false;
    private void reportGesture(String state,String label,float score,long elapsed,int hands,float progress,float[] bounds,int width,int height,int handId){
        JSObject result=new JSObject();result.put("state",state);result.put("gesture",label);result.put("score",score);result.put("elapsedMs",elapsed);result.put("hands",hands);
        result.put("progress",progress);result.put("handId",handId);
        if(bounds!=null){JSObject box=new JSObject();box.put("left",bounds[0]);box.put("top",bounds[1]);box.put("right",bounds[2]);box.put("bottom",bounds[3]);box.put("width",width);box.put("height",height);result.put("bounds",box);}
        notifyListeners("gestureStatus",result);
    }
    @PluginMethod public void setGestureActive(PluginCall call){
        main.post(()->{
            int percent=GestureGate.clampConfidence(call.getInt("confidencePercent",gestureConfidencePercent));
            if(percent!=gestureConfidencePercent){
                gestureConfidencePercent=percent;
                Log.i(HandGestureEngine.TAG,"Confirmation confidence="+percent+"%");
            }
            int hold=GestureGate.clampHoldMs(call.getInt("holdMs",gestureHoldMs));
            if(hold!=gestureHoldMs){gestureHoldMs=hold;Log.i(HandGestureEngine.TAG,"Confirmation hold="+hold+"ms");}
            boolean enabled=Boolean.TRUE.equals(call.getBoolean("active",false))&&gestureAnalysis!=null&&!gestureFailed&&foreground;
            if(gestureActive&&!enabled&&gestureEngine!=null){HandGestureEngine engine=gestureEngine;gestureExecutor.execute(engine::suspend);}
            if(enabled!=gestureActive)Log.i(HandGestureEngine.TAG,"Analysis active="+enabled);
            gestureActive=enabled;
            JSObject status=new JSObject();status.put("active",enabled);status.put("confidencePercent",gestureConfidencePercent);status.put("holdMs",gestureHoldMs);call.resolve(status);
        });
    }
    @PluginMethod public void finishGestureCycle(PluginCall call){
        main.post(()->{
            HandGestureEngine engine=gestureEngine;
            if(engine!=null)gestureExecutor.execute(engine::finishCycle);
            call.resolve();
        });
    }
    private void clearGesture(){
        gestureActive=false;gestureFailed=false;
        if(gestureAnalysis!=null){gestureAnalysis.clearAnalyzer();if(provider!=null)provider.unbind(gestureAnalysis);gestureAnalysis=null;}
        if(gestureEngine!=null){HandGestureEngine engine=gestureEngine;gestureEngine=null;gestureExecutor.execute(engine::close);}
    }
    private ImageAnalysis createGestureAnalysis(int rotation,int token){
        HandGestureEngine engine=new HandGestureEngine(getContext(),(state,label,score,ms,hands,progress,bounds,width,height,handId)->main.post(()->{
            if(token!=generation||gestureEngine==null||!gestureActive)return;
            reportGesture(state,label,score,ms,hands,progress,bounds,width,height,handId);
            if("error".equals(state)){gestureFailed=true;gestureActive=false;if(gestureAnalysis!=null)gestureAnalysis.clearAnalyzer();}
        }));
        gestureEngine=engine;
        ImageAnalysis analysis=new ImageAnalysis.Builder().setTargetRotation(rotation)
            .setResolutionSelector(new ResolutionSelector.Builder()
                .setAspectRatioStrategy(AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
                .setResolutionStrategy(new ResolutionStrategy(new Size(640,480),ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)).build())
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888).build();
        analysis.setAnalyzer(gestureExecutor,frame->{
            if(!gestureActive){frame.close();return;}
            engine.setConfidencePercent(gestureConfidencePercent);
            engine.setHoldMs(gestureHoldMs);
            engine.analyze(frame);
        });
        return analysis;
    }
    private androidx.camera.core.Camera camera;
    private Observer<PreviewView.StreamState> streamObserver;
    private Observer<CameraState> stateObserver;
    private PluginCall opening,taking;
    private Runnable openTimeout,shotTimeout;
    private int generation,shot;
    private boolean foreground=true,visible=false;
    private int x=0,y=0,w=1,h=1;
    private long startAt;
    private volatile long captureRequestNs;
    private volatile long sensorOffsetNs=Long.MIN_VALUE;
    private volatile boolean timingActive;
    private boolean zslActive;
    private boolean realtimeSensor;
    private final CameraCaptureSession.CaptureCallback timingCallback=new CameraCaptureSession.CaptureCallback(){
        @Override public void onCaptureStarted(CameraCaptureSession session,CaptureRequest request,long timestamp,long frameNumber){
            Integer intent=request.get(CaptureRequest.CONTROL_CAPTURE_INTENT);
            if(timingActive&&realtimeSensor&&(request.isReprocess()||Integer.valueOf(CaptureRequest.CONTROL_CAPTURE_INTENT_STILL_CAPTURE).equals(intent))){
                sensorOffsetNs=timestamp-captureRequestNs;
                timingActive=false;
                Log.i(TAG,"Sensor frame offset "+(sensorOffsetNs/1000000.0)+"ms reprocess="+request.isReprocess());
            }
        }
    };
    private final Executor ui=command->main.post(command);

    private void withProvider(java.util.function.Consumer<ProcessCameraProvider> run,java.util.function.Consumer<Throwable> fail){
        if(provider!=null){run.accept(provider);return;}
        try{
            if(providerFuture==null)providerFuture=ProcessCameraProvider.getInstance(getContext());
            providerFuture.addListener(()->{
                try{provider=providerFuture.get();run.accept(provider);}
                catch(Exception e){providerFuture=null;fail.accept(e);}
            },ui);
        }catch(Exception e){fail.accept(e);}
    }
    @PluginMethod public void list(PluginCall call){
        main.post(()->withProvider(p->{
            try{
                JSArray ids=new JSArray();
                for(CameraInfo info:p.getAvailableCameraInfos())ids.put(Camera2CameraInfo.from(info).getCameraId());
                JSObject result=new JSObject();result.put("ids",ids);call.resolve(result);
            }catch(Exception e){call.reject("CameraX inventory failed",e);}
        },e->call.reject("CameraX provider failed",new Exception(e))));
    }
    private void ensureView(){
        if(previewView!=null)return;
        WebView web=getBridge().getWebView();
        ViewGroup parent=(ViewGroup)web.getParent();
        host=new FrameLayout(getContext());
        host.setClipChildren(true);host.setClipToPadding(true);
        previewView=new PreviewView(getContext());
        previewView.setImplementationMode(PreviewView.ImplementationMode.PERFORMANCE);
        previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
        host.addView(previewView,new FrameLayout.LayoutParams(-1,-1));
        parent.addView(host,0,new ViewGroup.LayoutParams(w,h));
        web.setBackgroundColor(Color.TRANSPARENT);
        applyLayout();
    }
    private void applyLayout(){
        if(host==null)return;
        WebView web=getBridge().getWebView();
        ViewGroup.LayoutParams lp=host.getLayoutParams();
        if(lp.width!=w||lp.height!=h){lp.width=w;lp.height=h;host.setLayoutParams(lp);}
        host.setTranslationX(web.getLeft()+x);host.setTranslationY(web.getTop()+y);
        // The opaque WebView covers the surface while the aperture is closed.
        // Keep the view attached so CameraX can establish its SurfaceRequest.
        host.setAlpha(visible?1f:0f);
    }
    @PluginMethod public void layout(PluginCall call){
        main.post(()->{
            x=call.getInt("x",0);y=call.getInt("y",0);w=Math.max(1,call.getInt("width",1));h=Math.max(1,call.getInt("height",1));
            visible=Boolean.TRUE.equals(call.getBoolean("visible",false));applyLayout();call.resolve();
        });
    }
    @PluginMethod public void snapshot(PluginCall call){
        main.post(()->{
            Bitmap source=null,small=null;
            try{
                if(previewView==null||!visible||previewView.getPreviewStreamState().getValue()!=PreviewView.StreamState.STREAMING){call.reject("Preview unavailable");return;}
                source=previewView.getBitmap();
                if(source==null||source.getWidth()<2||source.getHeight()<2){call.reject("Preview unavailable");return;}
                float scale=Math.min(1f,480f/Math.max(source.getWidth(),source.getHeight()));
                small=Bitmap.createScaledBitmap(source,Math.max(1,Math.round(source.getWidth()*scale)),Math.max(1,Math.round(source.getHeight()*scale)),true);
                ByteArrayOutputStream out=new ByteArrayOutputStream();
                if(!small.compress(Bitmap.CompressFormat.JPEG,72,out))throw new IOException("Snapshot failed");
                JSObject result=new JSObject();result.put("dataUrl","data:image/jpeg;base64,"+android.util.Base64.encodeToString(out.toByteArray(),android.util.Base64.NO_WRAP));
                call.resolve(result);
            }catch(Exception e){call.reject("Snapshot failed",e);}
            finally{if(small!=null&&small!=source)small.recycle();if(source!=null)source.recycle();}
        });
    }
    @PluginMethod public void start(PluginCall call){
        final String id=call.getString("id");
        main.post(()->{
            if(id==null||!foreground||getContext().checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){call.reject("Camera unavailable");return;}
            final int token=++generation;close("Camera changed");
            opening=call;startAt=SystemClock.elapsedRealtime();
            gestureRequested=Boolean.TRUE.equals(call.getBoolean("gesture",false));
            ensureView();
            // A fresh PreviewView prevents a previous lens's STREAMING LiveData
            // from incorrectly marking the next camera ready before its surface is attached.
            host.removeAllViews();
            previewView=new PreviewView(getContext());
            previewView.setImplementationMode(PreviewView.ImplementationMode.PERFORMANCE);
            previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
            host.addView(previewView,new FrameLayout.LayoutParams(-1,-1));
            openTimeout=()->{if(token==generation&&opening!=null)fail("CameraX start timed out");};main.postDelayed(openTimeout,6500);
            withProvider(p->{
                if(token!=generation||!foreground)return;
                try{
                    CameraSelector selector=new CameraSelector.Builder().addCameraFilter(infos->{
                        List<CameraInfo> result=new ArrayList<>();
                        for(CameraInfo info:infos)if(id.equals(Camera2CameraInfo.from(info).getCameraId()))result.add(info);
                        return result;
                    }).build();
                    if(!p.hasCamera(selector))throw new IllegalStateException("CameraX cannot open ID "+id);
                    int rotation=previewView.getDisplay()==null?Surface.ROTATION_0:previewView.getDisplay().getRotation();
                    AspectRatioStrategy aspect=AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY;
                    ResolutionSelector previewResolution=new ResolutionSelector.Builder().setAspectRatioStrategy(aspect)
                        .setResolutionStrategy(new ResolutionStrategy(new Size(1440,1080),ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)).build();
                    ResolutionSelector captureResolution=new ResolutionSelector.Builder().setAspectRatioStrategy(aspect)
                        .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY).build();
                    preview=new Preview.Builder().setTargetRotation(rotation).setResolutionSelector(previewResolution).build();
                    CameraInfo info=selector.filter(p.getAvailableCameraInfos()).get(0);
                    Camera2CameraInfo info2=Camera2CameraInfo.from(info);
                    Integer clock=info2.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE);
                    realtimeSensor=Integer.valueOf(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME).equals(clock);
                    // Keep still capture in low-latency mode: some HALs advertise ZSL but
                    // cannot actually reprocess frames. Instant mode snapshots the live PreviewView.
                    zslActive=false;
                    imageCapture=buildCapture(rotation,captureResolution,false);
                    Log.i(TAG,"ID "+id+" ZSL advertised="+info.isZslSupported()+" realtime="+realtimeSensor);
                    preview.setSurfaceProvider(previewView.getSurfaceProvider());
                    if(gestureRequested){
                        try{
                            gestureAnalysis=createGestureAnalysis(rotation,token);
                            camera=p.bindToLifecycle((LifecycleOwner)getActivity(),selector,preview,imageCapture,gestureAnalysis);
                            Log.i(TAG,"Gesture analysis bound for ID "+id);
                        }catch(Exception e){
                            Log.w(TAG,"Gesture analysis combination unsupported; retaining normal camera",e);
                            clearGesture();p.unbind(preview,imageCapture);
                        }
                    }
                    try{if(camera==null)camera=p.bindToLifecycle((LifecycleOwner)getActivity(),selector,preview,imageCapture);}
                    catch(IllegalArgumentException e){
                        if(!zslActive)throw e;
                        Log.w(TAG,"ZSL combination unsupported, using low latency",e);
                        p.unbind(preview,imageCapture);
                        zslActive=false;imageCapture=buildCapture(rotation,captureResolution,false);
                        camera=p.bindToLifecycle((LifecycleOwner)getActivity(),selector,preview,imageCapture);
                    }
                    applyZoom(call.getFloat("zoom",1f));
                    stateObserver=state->{
                        if(token!=generation)return;
                        CameraState.StateError error=state.getError();
                        if(error!=null&&state.getType()==CameraState.Type.CLOSED)fail("CameraX error "+error.getCode());
                    };
                    camera.getCameraInfo().getCameraState().observe((LifecycleOwner)getActivity(),stateObserver);
                    streamObserver=state->{
                        if(token!=generation||opening==null||state!=PreviewView.StreamState.STREAMING)return;
                        ResolutionInfo res=imageCapture.getResolutionInfo();
                        if(res==null)return;
                        Size size=res.getResolution();boolean portrait=res.getRotationDegrees()%180!=0;
                        JSObject out=new JSObject();out.put("width",portrait?size.getHeight():size.getWidth());
                        out.put("gestureAvailable",gestureAnalysis!=null);
                        out.put("height",portrait?size.getWidth():size.getHeight());out.put("hasTorch",camera.getCameraInfo().hasFlashUnit());
                        ZoomState zoomState=camera.getCameraInfo().getZoomState().getValue();
                        if(zoomState!=null)out.put("zoomMax",zoomState.getMaxZoomRatio());
                        ExposureState exposure=camera.getCameraInfo().getExposureState();
                        if(exposure.isExposureCompensationSupported()){
                            out.put("exposureMin",exposure.getExposureCompensationRange().getLower());
                            out.put("exposureMax",exposure.getExposureCompensationRange().getUpper());
                            out.put("exposureStep",exposure.getExposureCompensationStep().doubleValue());
                            out.put("exposureIndex",exposure.getExposureCompensationIndex());
                        }
                        PluginCall c=opening;opening=null;clearOpenTimeout();
                        Log.i(TAG,"Ready ID "+id+" "+(SystemClock.elapsedRealtime()-startAt)+"ms "+out);
                        c.resolve(out);
                    };
                    previewView.getPreviewStreamState().observe((LifecycleOwner)getActivity(),streamObserver);
                }catch(Exception e){if(token==generation)fail("CameraX bind: "+e.getMessage());}
            },e->{if(token==generation)fail("CameraX init: "+e.getMessage());});
        });
    }
    private ImageCapture buildCapture(int rotation,ResolutionSelector resolution,boolean zsl){
        ImageCapture.Builder b=new ImageCapture.Builder().setTargetRotation(rotation).setResolutionSelector(resolution)
            .setCaptureMode(zsl?ImageCapture.CAPTURE_MODE_ZERO_SHUTTER_LAG:ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
            .setFlashMode(ImageCapture.FLASH_MODE_OFF).setJpegQuality(92);
        new Camera2Interop.Extender<>(b).setSessionCaptureCallback(timingCallback);
        return b.build();
    }
    private void applyZoom(float requested){
        if(camera==null)return;
        ZoomState state=camera.getCameraInfo().getZoomState().getValue();
        if(state==null)return;
        float value=Math.max(state.getMinZoomRatio(),Math.min(state.getMaxZoomRatio(),requested));
        camera.getCameraControl().setZoomRatio(value);
    }
    @PluginMethod public void setZoom(PluginCall call){main.post(()->{try{applyZoom(call.getFloat("zoom",1f));call.resolve();}catch(Exception e){call.reject("Zoom failed",e);}});}
    @PluginMethod public void setTorch(PluginCall call){
        main.post(()->{
            if(camera==null||!camera.getCameraInfo().hasFlashUnit()){call.reject("No torch");return;}
            ListenableFuture<Void> f=camera.getCameraControl().enableTorch(Boolean.TRUE.equals(call.getBoolean("on",false)));
            f.addListener(()->{try{f.get();call.resolve();}catch(Exception e){call.reject("Torch failed",e);}},ui);
        });
    }
    @PluginMethod public void setExposure(PluginCall call){
        main.post(()->{
            if(camera==null||opening!=null){call.reject("Camera not ready");return;}
            try{
                ExposureState state=camera.getCameraInfo().getExposureState();
                if(!state.isExposureCompensationSupported()){call.reject("Exposure not supported");return;}
                int index=state.getExposureCompensationRange().clamp(call.getInt("index",0));
                final int token=generation;
                ListenableFuture<Integer> future=camera.getCameraControl().setExposureCompensationIndex(index);
                future.addListener(()->{
                    try{
                        int applied=future.get();
                        if(token!=generation){call.reject("Camera changed");return;}
                        JSObject out=new JSObject();out.put("index",applied);call.resolve(out);
                        Log.i(TAG,"Exposure index "+applied);
                    }catch(Exception e){call.reject("Exposure failed",e);}
                },ui);
            }catch(Exception e){call.reject("Exposure failed",e);}
        });
    }
    @PluginMethod public void focus(PluginCall call){
        main.post(()->{
            if(camera==null||previewView==null){call.reject("Camera not ready");return;}
            try{
                float px=Math.max(0,Math.min(1,call.getFloat("x",.5f)))*previewView.getWidth();
                float py=Math.max(0,Math.min(1,call.getFloat("y",.5f)))*previewView.getHeight();
                MeteringPoint point=previewView.getMeteringPointFactory().createPoint(px,py);
                FocusMeteringAction action=new FocusMeteringAction.Builder(point,FocusMeteringAction.FLAG_AF|FocusMeteringAction.FLAG_AE).setAutoCancelDuration(3,TimeUnit.SECONDS).build();
                if(!camera.getCameraInfo().isFocusMeteringSupported(action)){call.reject("Focus not supported");return;}
                ListenableFuture<FocusMeteringResult> f=camera.getCameraControl().startFocusAndMetering(action);
                f.addListener(()->{try{JSObject result=new JSObject();result.put("focused",f.get().isFocusSuccessful());call.resolve(result);}catch(Exception e){call.reject("Focus failed",e);}},ui);
            }catch(Exception e){call.reject("Focus failed",e);}
        });
    }
    @PluginMethod public void capture(PluginCall call){
        main.post(()->{
            if(camera==null||imageCapture==null||opening!=null||taking!=null){call.reject("Camera not ready");return;}
            final int token=generation,seq=++shot;final long started=SystemClock.elapsedRealtime();
            final double aspect=call.getDouble("aspect",0.0);final boolean mirror=Boolean.TRUE.equals(call.getBoolean("mirror",false));
            taking=call;
            if(Boolean.TRUE.equals(call.getBoolean("instant",false))){
                captureVisibleFrame(call,token,seq,aspect,started);
                return;
            }
            captureRequestNs=SystemClock.elapsedRealtimeNanos();sensorOffsetNs=Long.MIN_VALUE;timingActive=true;
            try{
                final File file=File.createTempFile("timestamp-native-", ".jpg",getContext().getCacheDir());
                // CameraX owns sensor orientation. Preserve our existing crop/mirror and database contract.
                imageCapture.takePicture(new ImageCapture.OutputFileOptions.Builder(file).build(),io,new ImageCapture.OnImageSavedCallback(){
                    @Override public void onCaptureStarted(){
                        Log.i(TAG,"Capture started callback "+(SystemClock.elapsedRealtime()-started)+"ms");
                    }
                    @Override public void onImageSaved(ImageCapture.OutputFileResults result){
                        try{
                            long jpegAt=SystemClock.elapsedRealtime();
                            JSObject out=prepareJpeg(file,aspect,mirror);out.put("path",file.getAbsolutePath());
                            main.post(()->{
                                if(token!=generation||seq!=shot||taking!=call){file.delete();return;}
                                clearShotTimeout();taking=null;timingActive=false;
                                if(sensorOffsetNs!=Long.MIN_VALUE)out.put("sensorOffsetMs",sensorOffsetNs/1000000.0);
                                Log.i(TAG,"JPEG "+(jpegAt-started)+"ms prepared "+(SystemClock.elapsedRealtime()-started)+"ms "+out.optInt("width")+"x"+out.optInt("height"));
                                call.resolve(out);
                            });
                        }catch(Exception e){file.delete();main.post(()->{if(token==generation&&taking==call)rejectCapture("JPEG failed: "+e.getMessage());});}
                    }
                    @Override public void onError(ImageCaptureException e){file.delete();main.post(()->{if(token==generation&&taking==call)rejectCapture("Capture failed: "+e.getMessage());});}
                });
                shotTimeout=()->{if(token==generation&&seq==shot&&taking==call)fail("Capture timed out");};main.postDelayed(shotTimeout,10000);
            }catch(Exception e){rejectCapture("Capture failed: "+e.getMessage());}
        });
    }
    private void captureVisibleFrame(PluginCall call,int token,int seq,double aspect,long started){
        if(!Double.isFinite(aspect)||aspect<=0||aspect>10||previewView==null||!visible
                ||previewView.getPreviewStreamState().getValue()!=PreviewView.StreamState.STREAMING){
            rejectCapture("Preview not ready");return;
        }
        Bitmap frame;
        try{
            // Snapshot only camera pixels, never the WebView/overlay.
            // PreviewView supplies display rotation, crop and front-camera mirroring.
            frame=previewView.getBitmap();
            if(frame==null||frame.getWidth()<2||frame.getHeight()<2){if(frame!=null)frame.recycle();rejectCapture("Preview frame unavailable");return;}
        }catch(Exception e){rejectCapture("Preview snapshot failed: "+e.getMessage());return;}
        final long snapped=SystemClock.elapsedRealtime();
        Log.i(TAG,"Instant preview snapshot "+(snapped-started)+"ms "+frame.getWidth()+"x"+frame.getHeight());
        shotTimeout=()->{if(token==generation&&seq==shot&&taking==call)fail("Instant capture timed out");};main.postDelayed(shotTimeout,10000);
        io.execute(()->{
            File file=null;Bitmap cropped=null;
            try{
                int iw=frame.getWidth(),ih=frame.getHeight();
                int ow=Math.min(iw,Math.max(1,(int)Math.round(ih*aspect))),oh=Math.min(ih,Math.max(1,(int)Math.round(iw/aspect)));
                cropped=ow==iw&&oh==ih?frame:Bitmap.createBitmap(frame,(iw-ow)/2,(ih-oh)/2,ow,oh);
                file=File.createTempFile("timestamp-native-", ".jpg",getContext().getCacheDir());
                try(FileOutputStream out=new FileOutputStream(file)){if(!cropped.compress(Bitmap.CompressFormat.JPEG,92,out))throw new IOException("JPEG encode failed");}
                final File saved=file;
                JSObject result=new JSObject();result.put("path",saved.getAbsolutePath());result.put("width",ow);result.put("height",oh);result.put("snapshotMs",snapped-started);
                main.post(()->{
                    if(token!=generation||seq!=shot||taking!=call){saved.delete();return;}
                    clearShotTimeout();taking=null;
                    Log.i(TAG,"Instant JPEG ready "+(SystemClock.elapsedRealtime()-started)+"ms "+ow+"x"+oh);
                    call.resolve(result);
                });
            }catch(Exception e){if(file!=null)file.delete();main.post(()->{if(token==generation&&taking==call)rejectCapture("Instant JPEG failed: "+e.getMessage());});}
            finally{if(cropped!=null&&cropped!=frame)cropped.recycle();frame.recycle();}
        });
    }
    private JSObject prepareJpeg(File file,double aspect,boolean mirror)throws IOException{
        if(!Double.isFinite(aspect)||aspect<=0||aspect>10)throw new IOException("Invalid image aspect");
        BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;
        BitmapFactory.decodeFile(file.getAbsolutePath(),opts);
        if(opts.outWidth<=0||opts.outHeight<=0)throw new IOException("Invalid JPEG");
        ExifInterface exif=new ExifInterface(file.getAbsolutePath());
        int exifOrientation=exif.getAttributeInt(ExifInterface.TAG_ORIENTATION,ExifInterface.ORIENTATION_NORMAL);
        boolean rotated=exifOrientation>=5&&exifOrientation<=8;
        int iw=rotated?opts.outHeight:opts.outWidth,ih=rotated?opts.outWidth:opts.outHeight;
        int ow=Math.min(iw,Math.max(1,(int)Math.round(ih*aspect))),oh=Math.min(ih,Math.max(1,(int)Math.round(iw/aspect)));
        JSObject result=new JSObject();result.put("width",ow);result.put("height",oh);
        if(!mirror&&exifOrientation==ExifInterface.ORIENTATION_NORMAL&&ow==iw&&oh==ih)return result;
        Bitmap source=null,output=null;
        File adjusted=null;
        try{
            source=BitmapFactory.decodeFile(file.getAbsolutePath());if(source==null)throw new IOException("Cannot decode JPEG");
            Matrix transform=new Matrix();
            switch(exifOrientation){
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:transform.setScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_180:transform.setRotate(180);break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL:transform.setScale(1,-1);break;
                case ExifInterface.ORIENTATION_TRANSPOSE:transform.setRotate(90);transform.postScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_90:transform.setRotate(90);break;
                case ExifInterface.ORIENTATION_TRANSVERSE:transform.setRotate(270);transform.postScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_270:transform.setRotate(270);break;
            }
            RectF bounds=new RectF(0,0,source.getWidth(),source.getHeight());transform.mapRect(bounds);
            transform.postTranslate(-bounds.left,-bounds.top);
            if(mirror){transform.postScale(-1,1);transform.postTranslate(iw,0);}
            transform.postTranslate(-(iw-ow)/2f,-(ih-oh)/2f);
            output=Bitmap.createBitmap(ow,oh,Bitmap.Config.ARGB_8888);
            new Canvas(output).drawBitmap(source,transform,new Paint(Paint.FILTER_BITMAP_FLAG));
            adjusted=File.createTempFile("timestamp-native-adjust-", ".jpg",getContext().getCacheDir());
            try(FileOutputStream out=new FileOutputStream(adjusted)){if(!output.compress(Bitmap.CompressFormat.JPEG,92,out))throw new IOException("JPEG encode failed");}
            // The source file is private and temporary. Replace only once encoding succeeds.
            if(!adjusted.renameTo(file))throw new IOException("Cannot finalize JPEG");
            return result;
        }finally{if(source!=null)source.recycle();if(output!=null)output.recycle();if(adjusted!=null&&adjusted.exists())adjusted.delete();}
    }

    @PluginMethod public void release(PluginCall call){
        String path=call.getString("path","");
        io.execute(()->{try{File f=new File(path);if(f.getCanonicalFile().getParentFile().equals(getContext().getCacheDir().getCanonicalFile())&&f.getName().startsWith("timestamp-native-")&&f.getName().endsWith(".jpg"))f.delete();}catch(Exception ignored){}call.resolve();});
    }
    private void clearOpenTimeout(){if(openTimeout!=null)main.removeCallbacks(openTimeout);openTimeout=null;}
    private void clearShotTimeout(){if(shotTimeout!=null)main.removeCallbacks(shotTimeout);shotTimeout=null;}
    private void rejectCapture(String msg){timingActive=false;clearShotTimeout();if(taking!=null){taking.reject(msg);taking=null;}}
    private void fail(String msg){Log.e(TAG,msg);generation++;close(msg);JSObject o=new JSObject();o.put("message",msg);notifyListeners("cameraError",o);}
    private void close(String why){
        clearGesture();
        clearOpenTimeout();if(opening!=null){opening.reject(why);opening=null;}rejectCapture(why);
        if(previewView!=null&&streamObserver!=null)previewView.getPreviewStreamState().removeObserver(streamObserver);
        if(camera!=null&&stateObserver!=null)camera.getCameraInfo().getCameraState().removeObserver(stateObserver);
        streamObserver=null;stateObserver=null;
        if(provider!=null&&preview!=null&&imageCapture!=null)provider.unbind(preview,imageCapture);
        camera=null;preview=null;imageCapture=null;
    }
    @PluginMethod public void stop(PluginCall call){main.post(()->{generation++;close("Camera stopped");visible=false;applyLayout();call.resolve();});}
    @Override protected void handleOnPause(){main.post(()->{foreground=false;generation++;close("App paused");visible=false;applyLayout();});}
    @Override protected void handleOnResume(){main.post(()->foreground=true);}
    @Override protected void handleOnDestroy(){main.post(()->{foreground=false;generation++;close("Destroyed");io.shutdown();gestureExecutor.shutdown();});}
}
