package com.example.timestamp;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.hardware.camera2.*;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.*;
import android.util.Log;
import android.util.Size;
import android.util.SizeF;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.*;

/** Isolated Camera2 pilot. Never writes to the user's photo library. */
public final class NativeCameraLabActivity extends Activity {
    private static final String TAG="TimestampNativeLab";
    private HandlerThread thread;
    private Handler worker;
    private CameraManager manager;
    private SurfaceView preview;
    private FrameLayout viewfinder;
    private TextView status, zoomText;
    private Button shutter, flip, lens;
    private ScaleGestureDetector pinch;
    private final ArrayList<Lens> cameras=new ArrayList<>();
    private CameraDevice device;
    private CameraCaptureSession session;
    private ImageReader reader;
    private CaptureRequest.Builder repeating;
    private Lens current;
    private volatile boolean resumed, ready, capturing;
    private volatile int generation;
    private int retry;
    private volatile int side=CameraCharacteristics.LENS_FACING_BACK;
    private volatile float requestedZoom=1;
    private volatile Lens selected;
    private long openStarted, shotStarted;
    private long shotSequence;
    private Runnable shotTimeout;
    private boolean firstFrame;
    private Size jpegSize;
    private static final class Lens {
        final String id; final CameraCharacteristics meta; final int side; final double equivalent;
        float ratio=1;
        Lens(String id,CameraCharacteristics meta,int side,double equivalent){this.id=id;this.meta=meta;this.side=side;this.equivalent=equivalent;}
    }
    private int dp(float n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private void ui(Runnable r){runOnUiThread(()->{if(!isFinishing()&&!isDestroyed())r.run();});}
    private void report(String message){Log.i(TAG,message);ui(()->status.setText(message));}
    private Button button(String title,Runnable action){Button b=new Button(this);b.setText(title);b.setAllCaps(false);b.setOnClickListener(v->action.run());return b;}
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        manager=(CameraManager)getSystemService(CAMERA_SERVICE);
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(Color.BLACK);
        root.setPadding(dp(10),dp(8),dp(10),dp(12));
        LinearLayout top=new LinearLayout(this);top.setGravity(Gravity.CENTER_VERTICAL);
        TextView heading=new TextView(this);heading.setText("Native Camera ? TEST");heading.setTextColor(Color.WHITE);heading.setTextSize(19);
        top.addView(heading,new LinearLayout.LayoutParams(0,dp(48),1));top.addView(button("Back",this::finish));
        root.addView(top);
        status=new TextView(this);status.setTextColor(Color.WHITE);status.setTextSize(13);status.setText("Preparing camera?");
        root.addView(status,new LinearLayout.LayoutParams(-1,dp(74)));
        viewfinder=new FrameLayout(this);viewfinder.setBackgroundColor(Color.BLACK);
        preview=new SurfaceView(this);viewfinder.addView(preview,new FrameLayout.LayoutParams(-1,-1,Gravity.CENTER));
        root.addView(viewfinder,new LinearLayout.LayoutParams(-1,0,1));
        LinearLayout controls=new LinearLayout(this);controls.setGravity(Gravity.CENTER);
        flip=button("Front / Rear",()->changeSide());lens=button("Lens",()->cycleLens());
        controls.addView(flip,new LinearLayout.LayoutParams(0,dp(52),1));controls.addView(lens,new LinearLayout.LayoutParams(0,dp(52),1));
        root.addView(controls);
        LinearLayout zoomRow=new LinearLayout(this);zoomRow.setGravity(Gravity.CENTER);
        zoomRow.addView(button("?",()->zoomTo(requestedZoom/1.25f)));
        zoomText=new TextView(this);zoomText.setTextColor(Color.WHITE);zoomText.setGravity(Gravity.CENTER);zoomText.setTextSize(18);zoomText.setText("1.0?");
        zoomRow.addView(zoomText,new LinearLayout.LayoutParams(0,dp(48),1));zoomRow.addView(button("+",()->zoomTo(requestedZoom*1.25f)));
        root.addView(zoomRow);
        shutter=button("Test JPEG capture",()->capture());shutter.setEnabled(false);root.addView(shutter,new LinearLayout.LayoutParams(-1,dp(56)));
        TextView note=new TextView(this);note.setText("Diagnostic only ? test JPEG is temporary; existing photos and settings are unchanged.");note.setTextColor(0xffbbbbbb);note.setTextSize(12);root.addView(note);
        setContentView(root);
        pinch=new ScaleGestureDetector(this,new ScaleGestureDetector.SimpleOnScaleGestureListener(){
            @Override public boolean onScale(ScaleGestureDetector detector){zoomTo(requestedZoom*detector.getScaleFactor());return true;}
        });
        preview.setOnTouchListener((v,event)->{pinch.onTouchEvent(event);return true;});
        preview.getHolder().addCallback(new SurfaceHolder.Callback(){
            public void surfaceCreated(SurfaceHolder holder){scheduleInitial();}
            public void surfaceChanged(SurfaceHolder holder,int format,int width,int height){}
            public void surfaceDestroyed(SurfaceHolder holder){if(worker!=null)worker.post(()->{generation++;closeCamera();});}
        });
    }
    @Override protected void onResume(){
        super.onResume();resumed=true;
        thread=new HandlerThread("TimestampCamera2");thread.start();worker=new Handler(thread.getLooper());
        if(checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.CAMERA},11);return;}
        scheduleInitial();
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request==11&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)scheduleInitial();else report("Camera permission required.");
    }
    @Override protected void onPause(){
        resumed=false;ready=false;
        Handler h=worker;HandlerThread t=thread;
        if(h!=null)h.post(()->{generation++;closeCamera();});
        if(t!=null){t.quitSafely();try{t.join(1200);}catch(InterruptedException ignored){Thread.currentThread().interrupt();}}
        worker=null;thread=null;
        super.onPause();
    }
    private void scheduleInitial(){
        if(!resumed||worker==null||!preview.getHolder().getSurface().isValid()||checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED)return;
        worker.post(()->{if(!resumed||device!=null||current!=null)return;try{scan();Lens l=widest(side);if(l==null){side=CameraCharacteristics.LENS_FACING_FRONT;l=widest(side);}if(l==null){report("No usable camera");return;}requestedZoom=l.ratio;selected=l;open(l);}catch(Exception e){report("Scan failed: "+e.getMessage());}});
    }
    private void scan()throws CameraAccessException{
        cameras.clear();
        for(String id:manager.getCameraIdList()){
            CameraCharacteristics c=manager.getCameraCharacteristics(id);
            Integer f=c.get(CameraCharacteristics.LENS_FACING);if(f==null||(f!=CameraCharacteristics.LENS_FACING_BACK&&f!=CameraCharacteristics.LENS_FACING_FRONT))continue;
            SizeF s=c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);float[] a=c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
            double eq=(s!=null&&a!=null&&a.length==1&&a[0]>0&&s.getWidth()>0&&s.getHeight()>0)?Math.hypot(36,24)*a[0]/Math.hypot(s.getWidth(),s.getHeight()):Double.NaN;
            cameras.add(new Lens(id,c,f,eq));
        }
        for(int face:new int[]{CameraCharacteristics.LENS_FACING_BACK,CameraCharacteristics.LENS_FACING_FRONT}){
            double main=Double.NaN,dist=Double.MAX_VALUE,min=Double.POSITIVE_INFINITY;
            for(Lens l:cameras)if(l.side==face&&Double.isFinite(l.equivalent)){min=Math.min(min,l.equivalent);double d=Math.abs(l.equivalent-27);if(l.equivalent>=20&&l.equivalent<=35&&d<dist){main=l.equivalent;dist=d;}}
            if(!Double.isFinite(main))main=min;
            for(Lens l:cameras)if(l.side==face&&Double.isFinite(main)&&Double.isFinite(l.equivalent))l.ratio=Math.max(.1f,Math.round(l.equivalent/main*10)/10f);
        }
        cameras.sort(Comparator.comparingDouble(l->Double.isFinite(l.equivalent)?l.equivalent:Double.MAX_VALUE));
    }
    private Lens widest(int face){for(Lens l:cameras)if(l.side==face)return l;return null;}
    private void changeSide(){
        if(worker==null||capturing)return;worker.post(()->{int next=side==CameraCharacteristics.LENS_FACING_BACK?CameraCharacteristics.LENS_FACING_FRONT:CameraCharacteristics.LENS_FACING_BACK;Lens l=widest(next);if(l==null)return;side=next;requestedZoom=l.ratio;selected=l;open(l);});
    }
    private void cycleLens(){
        if(worker==null||capturing)return;worker.post(()->{ArrayList<Lens> same=new ArrayList<>();for(Lens l:cameras)if(l.side==side)same.add(l);if(same.isEmpty())return;Lens l=same.get((same.indexOf(selected)+1)%same.size());selected=l;requestedZoom=l.ratio;open(l);});
    }
    private void zoomTo(float value){
        Handler h=worker;if(h==null||capturing)return;
        h.post(()->{
            Lens low=widest(side);if(low==null)return;float max=3;
            for(Lens l:cameras)if(l.side==side)max=Math.max(max,l.ratio*1.5f);
            requestedZoom=Math.max(low.ratio,Math.min(max,value));Lens target=low;
            for(Lens l:cameras)if(l.side==side&&l.ratio<=requestedZoom+.001f&&l.ratio>=target.ratio)target=l;
            if(selected!=null&&target.ratio<selected.ratio&&requestedZoom>=selected.ratio-.06f)target=selected;
            if(target!=selected){selected=target;open(target);}else applyZoom();
            showZoom();
        });
    }
    private void showZoom(){final float z=requestedZoom;ui(()->zoomText.setText(String.format(Locale.US,"%.1f?",z)));}
    private static Size largest(Size[] sizes){
        if(sizes==null||sizes.length==0)throw new IllegalArgumentException("No JPEG output");
        Size best=sizes[0];for(Size s:sizes)if((long)s.getWidth()*s.getHeight()>(long)best.getWidth()*best.getHeight())best=s;return best;
    }
    private static Size choosePreview(Size[] sizes,Size jpeg){
        if(sizes==null||sizes.length==0)throw new IllegalArgumentException("No preview output");
        double ratio=(double)jpeg.getWidth()/jpeg.getHeight();Size best=sizes[0];double score=Double.MAX_VALUE;
        for(Size s:sizes){double cost=Math.abs((double)s.getWidth()/s.getHeight()-ratio)*20+Math.abs((long)s.getWidth()*s.getHeight()-1440L*1080)/2000000.0;if(Math.max(s.getWidth(),s.getHeight())>1920)cost+=100;if(cost<score){score=cost;best=s;}}return best;
    }
    private void open(Lens l){
        if(!resumed||worker==null)return;
        ready=false;capturing=false;retry=0;firstFrame=false;openStarted=SystemClock.elapsedRealtime();int token=++generation;
        closeCamera();current=l;selected=l;showZoom();ui(()->{shutter.setEnabled(false);lens.setText("ID "+l.id);});
        report("Opening ID "+l.id+" ?");
        worker.postDelayed(()->openAttempt(l,token),120);
    }
    private void openAttempt(Lens l,int token){
        if(!resumed||token!=generation)return;
        try{
            StreamConfigurationMap map=l.meta.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            if(map==null)throw new IllegalArgumentException("No streams");
            jpegSize=largest(map.getOutputSizes(ImageFormat.JPEG));
            Size p=choosePreview(map.getOutputSizes(SurfaceHolder.class),jpegSize);
            ui(()->{
                if(token!=generation||!resumed)return;
                int vw=viewfinder.getWidth(),vh=viewfinder.getHeight();
                if(vw>0&&vh>0){double aspect=(double)p.getHeight()/p.getWidth();int w=Math.min(vw,(int)(vh*aspect)),h=Math.min(vh,(int)(vw/aspect));preview.setLayoutParams(new FrameLayout.LayoutParams(w,h,Gravity.CENTER));}
                preview.setScaleX(l.side==CameraCharacteristics.LENS_FACING_FRONT?-1f:1f);
                preview.getHolder().setFixedSize(p.getWidth(),p.getHeight());
                Handler h=worker;if(h!=null)h.postDelayed(()->connect(l,token),80);
            });
        }catch(Exception e){fail(token,"Open setup failed: "+e);}
    }
    private void connect(Lens l,int token){
        if(!resumed||token!=generation||worker==null)return;
        try{
            if(!preview.getHolder().getSurface().isValid())throw new IllegalStateException("Preview surface unavailable");
            manager.openCamera(l.id,new CameraDevice.StateCallback(){
                @Override public void onOpened(CameraDevice d){if(!resumed||token!=generation){d.close();return;}device=d;configure(l,token);}
                @Override public void onDisconnected(CameraDevice d){d.close();if(token==generation)fail(token,"Camera disconnected");}
                @Override public void onError(CameraDevice d,int error){d.close();if(token!=generation)return;if((error==ERROR_CAMERA_IN_USE||error==ERROR_MAX_CAMERAS_IN_USE)&&retry++<3&&resumed){worker.postDelayed(()->connect(l,token),250);}else fail(token,"Camera error "+error);}
            },worker);
        }catch(Exception e){fail(token,"Open failed: "+e);}
    }
    private void configure(Lens l,int token){
        try{
            final Surface surface=preview.getHolder().getSurface();
            reader=ImageReader.newInstance(jpegSize.getWidth(),jpegSize.getHeight(),ImageFormat.JPEG,2);
            reader.setOnImageAvailableListener(r->onJpeg(r,token),worker);
            final Surface jpeg=reader.getSurface();
            device.createCaptureSession(Arrays.asList(surface,jpeg),new CameraCaptureSession.StateCallback(){
                @Override public void onConfigured(CameraCaptureSession s){
                    if(!resumed||token!=generation){s.close();return;}session=s;
                    try{
                        repeating=device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);repeating.addTarget(surface);
                        setAf(repeating,l);applyCrop(repeating,l);submitPreview(token);
                    }catch(Exception e){fail(token,"Preview failed: "+e);}
                }
                @Override public void onConfigureFailed(CameraCaptureSession s){s.close();fail(token,"Session unsupported on ID "+l.id);}
            },worker);
        }catch(Exception e){fail(token,"Session failed: "+e);}
    }
    private void setAf(CaptureRequest.Builder b,Lens l){
        int[] modes=l.meta.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES);
        if(modes!=null)for(int m:modes)if(m==CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE){b.set(CaptureRequest.CONTROL_AF_MODE,m);break;}
    }
    private void applyCrop(CaptureRequest.Builder b,Lens l){
        Rect active=l.meta.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);if(active==null)return;
        Float maximum=l.meta.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
        float z=Math.max(1,Math.min(maximum==null?1:maximum,requestedZoom/l.ratio));
        int w=Math.max(2,Math.round(active.width()/z)),h=Math.max(2,Math.round(active.height()/z));
        int x=active.centerX()-w/2,y=active.centerY()-h/2;
        b.set(CaptureRequest.SCALER_CROP_REGION,new Rect(x,y,x+w,y+h));
    }
    private void submitPreview(int token)throws CameraAccessException{
        session.setRepeatingRequest(repeating.build(),new CameraCaptureSession.CaptureCallback(){
            @Override public void onCaptureCompleted(CameraCaptureSession s,CaptureRequest r,TotalCaptureResult result){
                if(token!=generation||!resumed||firstFrame)return;firstFrame=true;ready=true;
                report("ID "+current.id+" ? first camera result "+(SystemClock.elapsedRealtime()-openStarted)+" ms ? JPEG "+jpegSize.getWidth()+"?"+jpegSize.getHeight());ui(()->shutter.setEnabled(true));
            }
        },worker);
    }
    private void applyZoom(){
        if(!ready||session==null||repeating==null||current==null)return;
        try{applyCrop(repeating,current);submitPreview(generation);}catch(Exception e){report("Zoom failed: "+e);}
    }
    private void capture(){
        Handler h=worker;if(h==null||!ready||capturing)return;
        capturing=true;shutter.setEnabled(false);h.post(()->{
            int token=generation;
            final long shot=++shotSequence;
            try{
                if(!ready||device==null||reader==null||session==null)throw new IllegalStateException("Camera not ready");
                shotStarted=SystemClock.elapsedRealtime();CaptureRequest.Builder b=device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                b.addTarget(reader.getSurface());setAf(b,current);applyCrop(b,current);b.set(CaptureRequest.JPEG_QUALITY,(byte)92);
                Integer rotation=current.meta.get(CameraCharacteristics.SENSOR_ORIENTATION);b.set(CaptureRequest.JPEG_ORIENTATION,rotation==null?0:rotation);
                session.capture(b.build(),new CameraCaptureSession.CaptureCallback(){
                    @Override public void onCaptureFailed(CameraCaptureSession s,CaptureRequest r,CaptureFailure failure){if(token==generation&&shot==shotSequence&&capturing){clearShotTimeout();capturing=false;report("Capture failed: "+failure.getReason());ui(()->shutter.setEnabled(ready));}}
                },worker);
                clearShotTimeout();
                shotTimeout=()->{if(token==generation&&shot==shotSequence&&capturing){
                    capturing=false;report("Capture timed out; reopening camera");Lens retryLens=current;
                    if(retryLens!=null)open(retryLens);
                }};
                worker.postDelayed(shotTimeout,5000);
            }catch(Exception e){clearShotTimeout();capturing=false;report("Capture failed: "+e);ui(()->shutter.setEnabled(ready));}
        });
    }
    private void onJpeg(ImageReader r,int token){
        try(Image image=r.acquireNextImage()){
            if(image==null||token!=generation||!capturing)return;
            clearShotTimeout();
            long jpegAt=SystemClock.elapsedRealtime();ByteBuffer data=image.getPlanes()[0].getBuffer();int bytes=data.remaining();if(bytes<=0)throw new IOException("Empty JPEG");
            File file=File.createTempFile("native-lab-", ".jpg",getCacheDir());
            try(FileOutputStream out=new FileOutputStream(file)){byte[] buffer=new byte[Math.min(64*1024,bytes)];while(data.hasRemaining()){int n=Math.min(buffer.length,data.remaining());data.get(buffer,0,n);out.write(buffer,0,n);}out.getFD().sync();}
            finally{if(!file.delete())file.deleteOnExit();}
            report("ID "+current.id+" ? JPEG "+jpegSize.getWidth()+"?"+jpegSize.getHeight()+" ? "+bytes/1024+" KB ? capture "+(jpegAt-shotStarted)+" ms ? total "+(SystemClock.elapsedRealtime()-shotStarted)+" ms");
        }catch(Exception e){report("JPEG failed: "+e);}
        finally{if(token==generation){capturing=false;ui(()->shutter.setEnabled(ready));}}
    }
    private void fail(int token,String message){if(token!=generation)return;closeCamera();current=null;report(message+" ? Back to use WebView");ui(()->shutter.setEnabled(false));}
    private void clearShotTimeout(){if(shotTimeout!=null&&worker!=null)worker.removeCallbacks(shotTimeout);shotTimeout=null;}
    private void closeCamera(){
        clearShotTimeout();
        ready=false;capturing=false;
        if(session!=null){session.close();session=null;}
        if(device!=null){device.close();device=null;}
        if(reader!=null){reader.close();reader=null;}
        repeating=null;current=null;
    }
    @Override public boolean onKeyDown(int key,KeyEvent event){if((key==KeyEvent.KEYCODE_VOLUME_DOWN||key==KeyEvent.KEYCODE_VOLUME_UP)&&event.getRepeatCount()==0){capture();return true;}return super.onKeyDown(key,event);}
}
