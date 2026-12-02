package com.example.timestamp.cameralab;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.hardware.camera2.*;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.*;
import android.util.Log;
import android.util.Range;
import android.util.Size;
import android.view.*;
import android.widget.*;
import java.util.*;

/** Isolated experiment. No location permission, network, library access, or saved image files. */
public final class CameraLabActivity extends Activity {
    private static final String TAG = "TimestampCameraLab";
    private final Handler ui = new Handler(Looper.getMainLooper());
    private HandlerThread thread;
    private Handler camera;
    private CameraManager manager;
    private SurfaceView preview;
    private Spinner lenses;
    private TextView status;
    private Button benchmark;
    private volatile boolean resumed;
    private volatile Surface surface;
    private volatile String selected;
    private String[] ids = new String[0];
    private CameraDevice device;
    private CameraCaptureSession session;
    private ImageReader reader;
    private CameraCharacteristics chars;
    private int generation;
    private boolean ready, running, measuringFps;
    private long openingAt, captureAt, fpsStart, fpsLast;
    private int fpsFrames, opened, captures;
    private Size jpegSize;
    private final List<Double> openTimes = new ArrayList<>();
    private final List<Double> jpegTimes = new ArrayList<>();
    private final List<Long> jpegSizes = new ArrayList<>();
    private final List<Double> uiIntervals = new ArrayList<>();
    private long lastUiFrame;
    private volatile boolean recordUi;
    private final Choreographer.FrameCallback uiFrame = new Choreographer.FrameCallback() {
        @Override public void doFrame(long ns) {
            if (!recordUi) return;
            if (lastUiFrame > 0) uiIntervals.add((ns - lastUiFrame)/1e6);
            lastUiFrame = ns;
            Choreographer.getInstance().postFrameCallback(this);
        }
    };
    private static long now() { return SystemClock.elapsedRealtimeNanos(); }
    private static double ms(long ns) { return ns / 1e6; }
    private void report(String text) {
        Log.i(TAG, text);
        ui.post(() -> status.setText(text));
    }
    private void setControls(boolean enable) {
        ui.post(() -> { benchmark.setEnabled(enable); lenses.setEnabled(!running); });
    }
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        manager = (CameraManager)getSystemService(Context.CAMERA_SERVICE);
        thread = new HandlerThread("CameraLabWorker");
        thread.start(); camera = new Handler(thread.getLooper());
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(12, 12, 12, 12);
        TextView title = new TextView(this);
        title.setText("Timestamp · Native Camera Lab\nPublic Camera2 only · photos discarded");
        title.setTextSize(18);
        root.addView(title);
        lenses = new Spinner(this);
        root.addView(lenses, new LinearLayout.LayoutParams(-1,-2));
        preview = new SurfaceView(this);
        root.addView(preview, new LinearLayout.LayoutParams(-1,0,1));
        benchmark = new Button(this); benchmark.setText("Run 5 opens + 100 JPEG captures");
        benchmark.setEnabled(false);
        root.addView(benchmark, new LinearLayout.LayoutParams(-1,-2));
        status = new TextView(this); status.setText("Checking camera permission…");
        status.setTextSize(13); root.addView(status, new LinearLayout.LayoutParams(-1,-2));
        setContentView(root);
        benchmark.setOnClickListener(v -> camera.post(this::beginBenchmark));
        preview.getHolder().addCallback(new SurfaceHolder.Callback() {
            public void surfaceCreated(SurfaceHolder holder) {
                surface=holder.getSurface(); camera.post(CameraLabActivity.this::ensureOpen);
            }
            public void surfaceChanged(SurfaceHolder holder,int format,int w,int h) {
                surface=holder.getSurface(); camera.post(CameraLabActivity.this::ensureOpen);
            }
            public void surfaceDestroyed(SurfaceHolder holder) {
                surface=null; camera.post(() -> stop("surface destroyed"));
            }
        });
        if (checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED) enumerate();
        else requestPermissions(new String[]{Manifest.permission.CAMERA},42);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==42&&grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED) enumerate();
        else report("Camera permission required");
    }
    private static String facing(CameraCharacteristics c) {
        Integer f=c.get(CameraCharacteristics.LENS_FACING);
        return f==null?"unknown":f==CameraCharacteristics.LENS_FACING_BACK?"back":f==CameraCharacteristics.LENS_FACING_FRONT?"front":"external";
    }
    private void enumerate() {
        try {
            ids = manager.getCameraIdList();
            List<String> names = new ArrayList<>();
            int initial=0;
            for(int i=0;i<ids.length;i++){
                String id=ids[i]; CameraCharacteristics c=manager.getCameraCharacteristics(id);
                Set<String> physical=Build.VERSION.SDK_INT>=28?c.getPhysicalCameraIds():Collections.emptySet();
                Range<Float> zoom=Build.VERSION.SDK_INT>=30?c.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE):null;
                float[] focal=c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                Integer level=c.get(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL);
                Log.i(TAG,"PUBLIC_CAMERA id="+id+" facing="+facing(c)+" physical="+physical+" zoom="+zoom+
                        " focalMm="+Arrays.toString(focal)+" level="+level);
                names.add(id+" · "+facing(c)+(physical.isEmpty()?"":" · "+physical.size()+" physical"));
                if(facing(c).equals("back"))initial=i;
            }
            Log.i(TAG,"PUBLIC_COUNT="+ids.length);
            if(ids.length==0){report("No public camera");return;}
            selected=ids[initial];
            ArrayAdapter<String> adapter=new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,names);
            lenses.setAdapter(adapter);lenses.setSelection(initial);
            lenses.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener(){
                public void onNothingSelected(android.widget.AdapterView<?> p){}
                public void onItemSelected(android.widget.AdapterView<?> p,View v,int position,long rowId){
                    String next=ids[position];
                    if(!next.equals(selected)){selected=next;camera.post(()->{stop("switch");camera.postDelayed(CameraLabActivity.this::ensureOpen,250);});}
                }
            });
            camera.post(this::ensureOpen);
        } catch(Exception e){report("Inventory failed: "+e.getClass().getSimpleName());}
    }
    @Override protected void onResume(){super.onResume();resumed=true;if(camera!=null)camera.post(this::ensureOpen);}
    @Override protected void onPause(){resumed=false;if(camera!=null)camera.post(()->stop("paused"));super.onPause();}
    @Override protected void onDestroy(){resumed=false; if(camera!=null)camera.post(()->{stop("destroyed");thread.quitSafely();});super.onDestroy();}
    private void ensureOpen(){
        if(!resumed||surface==null||!surface.isValid()||selected==null||device!=null||ready||openingAt!=0)return;
        open(selected);
    }
    private Size closest(Size[] sizes,int targetW,int targetH) {
        if(sizes==null||sizes.length==0)throw new IllegalStateException("No supported output size");
        double targetAspect=(double)targetW/targetH;
        long targetArea=(long)targetW*targetH;
        return Arrays.stream(sizes).min(Comparator.comparingDouble(s->
            Math.abs(Math.log((double)s.getWidth()/s.getHeight()/targetAspect))*5+
            Math.abs(Math.log((double)s.getWidth()*s.getHeight()/targetArea)))).orElseThrow(IllegalStateException::new);
    }
    private void af(CaptureRequest.Builder b){
        int[] modes=chars.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES);
        if(modes!=null)for(int m:modes)if(m==CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE){
            b.set(CaptureRequest.CONTROL_AF_MODE,m);break;
        }
        b.set(CaptureRequest.CONTROL_AE_MODE,CaptureRequest.CONTROL_AE_MODE_ON);
    }
    @SuppressLint("MissingPermission")
    private void open(String id){
        if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED)return;
        if(!resumed||surface==null)return;
        int token=++generation;openingAt=now();ready=false;setControls(false);
        try{
            chars=manager.getCameraCharacteristics(id);
            StreamConfigurationMap map=chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            if(map==null)throw new IllegalStateException("No stream configuration");
            Size previewSize=closest(map.getOutputSizes(SurfaceHolder.class),1920,1080);
            jpegSize=closest(map.getOutputSizes(ImageFormat.JPEG),1440,1080);
            // Set buffer size on the UI thread, then open only if this generation is current.
            ui.post(()->{
                if(!resumed||surface==null)return;
                preview.getHolder().setFixedSize(previewSize.getWidth(),previewSize.getHeight());
                camera.post(()->{
                    if(token!=generation||!resumed||surface==null)return;
                    openDevice(id,token,previewSize);
                });
            });
        }catch(Exception e){fail("open "+e);}
        camera.postDelayed(()->{if(token==generation&&!ready)fail("open timeout");},10000);
    }
    @SuppressLint("MissingPermission")
    private void openDevice(String id,int token,Size previewSize){
        try{
            reader=ImageReader.newInstance(jpegSize.getWidth(),jpegSize.getHeight(),ImageFormat.JPEG,2);
            reader.setOnImageAvailableListener(r->onImage(r,token),camera);
            manager.openCamera(id,new CameraDevice.StateCallback(){
                @Override public void onOpened(CameraDevice d){
                    if(token!=generation||!resumed){d.close();return;}
                    device=d;configure(token,previewSize);
                }
                @Override public void onDisconnected(CameraDevice d){d.close();if(token==generation)fail("disconnected");}
                @Override public void onError(CameraDevice d,int error){d.close();if(token==generation)fail("camera error "+error);}
            },camera);
        }catch(Exception e){fail("openDevice "+e);}
    }
    private void configure(int token,Size previewSize){
        try{
            Surface target=surface;
            device.createCaptureSession(Arrays.asList(target,reader.getSurface()),new CameraCaptureSession.StateCallback(){
                @Override public void onConfigured(CameraCaptureSession s){
                    if(token!=generation||!resumed){s.close();return;}
                    session=s;
                    try{
                        CaptureRequest.Builder b=device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                        b.addTarget(target);af(b);
                        s.setRepeatingRequest(b.build(),new CameraCaptureSession.CaptureCallback(){
                            @Override public void onCaptureCompleted(CameraCaptureSession sess,CaptureRequest req,TotalCaptureResult res){
                                if(token!=generation)return;
                                long ts=now();
                                if(!ready){
                                    ready=true;double elapsed=ms(ts-openingAt);openingAt=0;
                                    Log.i(TAG,"OPEN_READY id="+selected+" ms="+elapsed+" preview="+previewSize+" jpeg="+jpegSize);
                                    if(running){
                                        openTimes.add(elapsed);opened++;
                                        if(opened<5)camera.postDelayed(()->reopenForBenchmark(token),300);
                                        else camera.postDelayed(()->startFps(token),350);
                                    }else{
                                        report("Ready · camera "+selected+" · JPEG "+jpegSize);
                                        setControls(true);
                                    }
                                }
                                if(measuringFps){
                                    Long sensor=res.get(CaptureResult.SENSOR_TIMESTAMP);
                                    long t=sensor!=null?sensor:ts;
                                    if(fpsFrames==0)fpsStart=t;
                                    fpsLast=t;fpsFrames++;
                                }
                            }
                        },camera);
                    }catch(Exception e){fail("preview "+e);}
                }
                @Override public void onConfigureFailed(CameraCaptureSession s){s.close();if(token==generation)fail("session configuration failed");}
            },camera);
        }catch(Exception e){fail("configure "+e);}
    }
    private void closeResources(){
        generation++;openingAt=0;ready=false;measuringFps=false;captureAt=0;
        if(session!=null){try{session.stopRepeating();}catch(Exception ignored){}session.close();session=null;}
        if(device!=null){device.close();device=null;}
        if(reader!=null){reader.close();reader=null;}
    }
    private void stop(String reason){
        boolean wasRunning=running;running=false;closeResources();setControls(false);endUi();
        if(wasRunning)report("Benchmark cancelled: "+reason);
    }
    private void fail(String message){stop("error");report("FAIL "+message);}
    private void beginBenchmark(){
        if(!ready||running||!resumed)return;
        running=true;opened=0;captures=0;openTimes.clear();jpegTimes.clear();jpegSizes.clear();
        setControls(false);
        ui.post(()->{uiIntervals.clear();lastUiFrame=0;recordUi=true;Choreographer.getInstance().postFrameCallback(uiFrame);});
        report("Benchmark started: 5 opens, 100 JPEGs, no file output");
        closeResources();camera.postDelayed(this::ensureOpen,250);
    }
    private void reopenForBenchmark(int token){
        if(token!=generation||!running)return;
        closeResources();camera.postDelayed(this::ensureOpen,250);
    }
    private void startFps(int token){
        if(token!=generation||!running||!ready)return;
        fpsFrames=0;fpsStart=0;fpsLast=0;measuringFps=true;
        camera.postDelayed(()->{
            if(token!=generation||!running)return;
            measuringFps=false;
            double fps=fpsLast>fpsStart?(fpsFrames-1)*1e9/(fpsLast-fpsStart):0;
            Log.i(TAG,"PREVIEW_SENSOR_FPS="+fps+" frames="+fpsFrames);
            captureOne(token);
        },2000);
    }
    private void captureOne(int token){
        if(token!=generation||!running||!ready)return;
        try{
            CaptureRequest.Builder b=device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
            b.addTarget(reader.getSurface());af(b);
            b.set(CaptureRequest.JPEG_QUALITY,(byte)92);
            captureAt=now();
            session.capture(b.build(),new CameraCaptureSession.CaptureCallback(){
                @Override public void onCaptureFailed(CameraCaptureSession s,CaptureRequest r,CaptureFailure f){if(token==generation)fail("still request failed");}
            },camera);
            long marker=captureAt;
            camera.postDelayed(()->{if(token==generation&&captureAt==marker&&running)fail("JPEG timeout");},8000);
        }catch(Exception e){fail("capture "+e);}
    }
    private void onImage(ImageReader r,int token){
        if(token!=generation)return;
        try(Image image=r.acquireNextImage()){
            if(image==null)return;
            if(!running||captureAt==0)return;
            java.nio.ByteBuffer data=image.getPlanes()[0].getBuffer();
            int size=data.remaining();
            // Materialize only this JPEG in memory, matching an image transfer, not disk or gallery.
            byte[] bytes=new byte[size];data.get(bytes);
            if(size<4||(bytes[0]&255)!=255||(bytes[1]&255)!=216)throw new IllegalStateException("Invalid JPEG");
            jpegTimes.add(ms(now()-captureAt));jpegSizes.add((long)size);captureAt=0;captures++;
        }catch(Exception e){fail("JPEG read "+e);return;}
        if(captures%20==0)report("Captured "+captures+"/100 · discarded");
        if(captures>=100){finishBenchmark();return;}
        camera.post(()->captureOne(token));
    }
    private static String stats(List<Double> input){
        if(input.isEmpty())return "n=0";
        List<Double> a=new ArrayList<>(input);Collections.sort(a);
        return String.format(Locale.US,"n=%d median=%.1f p95=%.1f max=%.1f",a.size(),a.get(a.size()/2),a.get((int)Math.ceil(a.size()*.95)-1),a.get(a.size()-1));
    }
    private void endUi(){ui.post(()->{recordUi=false;Choreographer.getInstance().removeFrameCallback(uiFrame);});}
    private void finishBenchmark(){
        running=false;
        String result="BENCHMARK_DONE id="+selected+" JPEG="+jpegSize+" openMs["+stats(openTimes)+"] JPEGms["+stats(jpegTimes)+"]";
        Log.i(TAG,result);
        ui.post(()->{
            recordUi=false;Choreographer.getInstance().removeFrameCallback(uiFrame);
            Log.i(TAG,"NATIVE_LAB_UI_INTERVAL_MS "+stats(uiIntervals));
            status.setText(result);benchmark.setEnabled(true);lenses.setEnabled(true);
        });
    }
}
