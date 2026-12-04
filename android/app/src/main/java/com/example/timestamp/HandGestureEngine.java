package com.example.timestamp;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Matrix;
import android.os.SystemClock;
import android.util.Log;
import androidx.camera.core.ImageProxy;
import com.google.mediapipe.framework.image.BitmapImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.vision.core.RunningMode;
import com.google.mediapipe.tasks.vision.gesturerecognizer.GestureRecognizer;
import com.google.mediapipe.tasks.vision.gesturerecognizer.GestureRecognizerResult;
import com.google.mediapipe.tasks.components.containers.Category;
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark;
import java.util.List;
import java.util.ArrayList;

/** Owned by the single analysis executor. No frames are saved or sent over the bridge. */
final class HandGestureEngine implements AutoCloseable {
    static final String TAG="TimestampGesture";
    interface Listener { void update(String state,String gesture,float score,long elapsedMs,int hands,float progress,float[] bounds,int width,int height,int handId); }
    private final Context context;
    private final Listener listener;
    private final GestureSession session=new GestureSession();
    private GestureRecognizer recognizer;
    private long lastFrame=-1,lastReport=-1;
    private String lastLabel="";
    private int lastHands=-1;
    private boolean firstFrame=true;
    private boolean failed;
    HandGestureEngine(Context context,Listener listener){this.context=context.getApplicationContext();this.listener=listener;}
    void analyze(ImageProxy frame){
        Bitmap original=null,rotated=null,scaled=null;
        MPImage image=null;
        try{
            if(failed)return;
            long now=SystemClock.elapsedRealtime();
            if(lastFrame>=0&&now-lastFrame<160)return; // <= 6.25 FPS
            lastFrame=now;
            if(recognizer==null){
                long start=SystemClock.elapsedRealtime();
                BaseOptions base=BaseOptions.builder().setModelAssetPath("gesture_recognizer.task").build();
                recognizer=GestureRecognizer.createFromOptions(context,GestureRecognizer.GestureRecognizerOptions.builder()
                    .setBaseOptions(base).setRunningMode(RunningMode.VIDEO).setNumHands(2)
                    .setMinHandDetectionConfidence(.4f).setMinHandPresenceConfidence(.4f).setMinTrackingConfidence(.4f).build());
                listener.update("ready","None",0,SystemClock.elapsedRealtime()-start,0,0,null,0,0,-1);
                Log.i(TAG,"Offline model ready "+(SystemClock.elapsedRealtime()-start)+"ms");
            }
            long start=SystemClock.elapsedRealtime();
            original=frame.toBitmap();
            if(firstFrame){
                firstFrame=false;
                Log.i(TAG,"Input "+frame.getWidth()+"x"+frame.getHeight()+" bitmap="+original.getWidth()+"x"+original.getHeight()+" rotation="+frame.getImageInfo().getRotationDegrees()+" format="+frame.getFormat());
            }
            int degrees=frame.getImageInfo().getRotationDegrees();
            Matrix matrix=new Matrix();matrix.postRotate(degrees);
            rotated=degrees==0?original:Bitmap.createBitmap(original,0,0,original.getWidth(),original.getHeight(),matrix,true);
            float scale=Math.min(1f,640f/Math.max(rotated.getWidth(),rotated.getHeight()));
            scaled=scale==1f?rotated:Bitmap.createScaledBitmap(rotated,Math.max(1,Math.round(rotated.getWidth()*scale)),Math.max(1,Math.round(rotated.getHeight()*scale)),true);
            image=new BitmapImageBuilder(scaled).build();
            GestureRecognizerResult result=recognizer.recognizeForVideo(image,now);
            int hands=result.landmarks().size();
            List<GestureSession.Observation> observations=new ArrayList<>(2);
            for(int i=0;i<hands&&i<2;i++){
                List<NormalizedLandmark> points=result.landmarks().get(i);
                if(points.isEmpty())continue;
                String label="None";float score=0;
                if(i<result.gestures().size())for(Category category:result.gestures().get(i)){
                    if(category.score()>score){label=category.categoryName();score=category.score();}
                }
                String side="";
                if(i<result.handedness().size()&&!result.handedness().get(i).isEmpty()){
                    Category category=result.handedness().get(i).get(0);
                    if(category.score()>=.65f)side=category.categoryName();
                }
                float left=1,top=1,right=0,bottom=0;
                for(NormalizedLandmark point:points){
                    left=Math.min(left,point.x());right=Math.max(right,point.x());
                    top=Math.min(top,point.y());bottom=Math.max(bottom,point.y());
                }
                NormalizedLandmark wrist=points.get(0);
                observations.add(new GestureSession.Observation(label,score,side,wrist.x(),wrist.y(),new float[]{left,top,right,bottom}));
            }
            GestureSession.Result selected=session.update(observations,now);
            GestureSession.Track track=selected.track;
            boolean confirmed=selected.confirmed;
            String label=track==null?"None":track.observation.label;
            float score=track==null?0:track.observation.score;
            long elapsed=SystemClock.elapsedRealtime()-start;
            float[] bounds=track==null?null:track.observation.bounds;
            listener.update(confirmed?"confirmed":track!=null&&track.gate.isConfirming()?"confirming":"detecting",label,score,elapsed,hands,selected.progress,bounds,scaled.getWidth(),scaled.getHeight(),track==null?-1:track.id);
            if(confirmed||hands!=lastHands||!label.equals(lastLabel)||now-lastReport>=500){
                Log.i(TAG,(confirmed?"Confirmed ":"Frame ")+"hands="+hands+" gesture="+label+" score="+score+" analysis="+elapsed+"ms");
                lastReport=now;lastLabel=label;lastHands=hands;
            }
        }catch(Exception|LinkageError e){
            failed=true;Log.e(TAG,"Gesture recognition unavailable",e);
            listener.update("error","None",0,0,0,0,null,0,0,-1);
        }finally{
            if(image!=null)image.close();
            if(scaled!=null&&scaled!=rotated)scaled.recycle();
            if(rotated!=null&&rotated!=original)rotated.recycle();
            if(original!=null)original.recycle();
            frame.close();
        }
    }
    void setConfidencePercent(int percent){session.setConfidencePercent(percent);}
    void setHoldMs(int ms){session.setHoldMs(ms);}
    void finishCycle(){session.finishCycle();}
    void suspend(){session.suspend();lastLabel="";lastHands=-1;lastReport=-1;}
    @Override public void close(){if(recognizer!=null){recognizer.close();recognizer=null;}session.reset();}
}
