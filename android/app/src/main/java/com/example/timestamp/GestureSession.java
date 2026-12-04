package com.example.timestamp;

import java.util.ArrayList;
import java.util.List;

/** Two independent confirmation gates; one globally owned shutter cycle.
 * Track by wrist position and handedness, never MediaPipe result list index.
 * Owned by the single analysis executor. */
final class GestureSession {
    static final class Observation {
        final String label,side;
        final float score,x,y;
        final float[] bounds;
        Observation(String label,float score,String side,float x,float y,float[] bounds){
            this.label=label;this.score=score;this.side=side;this.x=x;this.y=y;this.bounds=bounds;
        }
    }
    static final class Track {
        final int id;
        final GestureGate gate=new GestureGate();
        Observation observation;
        long lastSeen;
        boolean visible;
        Track(int id,Observation observation,long now){this.id=id;this.observation=observation;lastSeen=now;visible=true;}
    }
    static final class Result {
        final Track track;
        final boolean confirmed;
        final float progress;
        Result(Track track,boolean confirmed,float progress){this.track=track;this.confirmed=confirmed;this.progress=progress;}
    }
    private final List<Track> tracks=new ArrayList<>(2);
    private int nextId=1,confidence=GestureGate.DEFAULT_CONFIDENCE_PERCENT;
    private int holdMs=GestureGate.DEFAULT_HOLD_MS;
    private int selectedId=-1,winnerId=-1;
    private boolean cyclePending=false;
    void setConfidencePercent(int percent){
        confidence=GestureGate.clampConfidence(percent);
        for(Track t:tracks)t.gate.setConfidencePercent(confidence);
    }
    void setHoldMs(int ms){
        holdMs=GestureGate.clampHoldMs(ms);
        for(Track t:tracks)t.gate.setHoldMs(holdMs);
    }
    private float cost(Track t,Observation o){
        Observation old=t.observation;
        float distance=(float)Math.hypot(old.x-o.x,old.y-o.y);
        boolean known=!old.side.isEmpty()&&!o.side.isEmpty();
        // Wrist movement can be large after a capture pause. Prefer the same
        // handedness, but permit a nearby track when handedness is noisy.
        if(known&&old.side.equals(o.side))return Math.min(.54f,distance*.65f);
        if(known)return distance+.60f;
        return distance+.12f;
    }
    private Track byId(int id){
        for(Track t:tracks)if(t.id==id)return t;
        return null;
    }
    Result update(List<Observation> observations,long now){
        int n=Math.min(2,observations.size());
        for(Track t:tracks)t.visible=false;
        // Exhaustively match the at-most-two observations with existing tracks.
        // Penalize spawning a new track more than normal movement, but never
        // assign the same track to two hands.
        int a=-1,b=-1;
        float best=Float.POSITIVE_INFINITY;
        int count=tracks.size();
        for(int i=-1;i<count;i++){
            for(int j=-1;j<(n==2?count:0);j++){
                if(i>=0&&i==j)continue;
                if(n==0)continue;
                float c=i<0?.72f:cost(tracks.get(i),observations.get(0));
                if(n==2)c+=j<0?.72f:cost(tracks.get(j),observations.get(1));
                if(c<best){best=c;a=i;b=j;}
            }
        }
        Track[] matched=new Track[]{a<0?null:tracks.get(a),b<0?null:tracks.get(b)};
        for(int i=0;i<n;i++){
            Observation o=observations.get(i);
            Track t=matched[i];
            if(t==null){
                t=new Track(nextId++,o,now);t.gate.setConfidencePercent(confidence);t.gate.setHoldMs(holdMs);
                // New hands entering during an existing shutter cycle cannot
                // queue a second exposure.
                if(cyclePending)t.gate.latch();
                // Re-identification must not bypass the release requirement.
                // If a still-latched track could be this hand, inherit its lock.
                for(Track previous:tracks){
                    if(previous.gate.isLatched()&&(o.side.isEmpty()||previous.observation.side.isEmpty()||o.side.equals(previous.observation.side))){
                        t.gate.latch();break;
                    }
                }
                tracks.add(t);
            }
            t.observation=o;t.lastSeen=now;t.visible=true;
        }
        Track winner=null;
        for(Track t:tracks){
            if(cyclePending){
                if(t.visible)t.gate.latch();
                else t.gate.update("None",0,now,false);
                continue;
            }
            Observation o=t.observation;
            if(t.gate.update(t.visible?o.label:"None",t.visible?o.score:0,now,t.visible)){
                if(winner==null||o.score>winner.observation.score)winner=t;
            }
        }
        if(winner!=null){
            cyclePending=true;winnerId=winner.id;selectedId=winner.id;
            // Both held hands are disarmed. Each can independently rearm with
            // a deliberate neutral pose, so the other can remain in frame.
            for(Track t:tracks)if(t.visible)t.gate.latch();
        }
        tracks.removeIf(t->!t.visible&&now-t.lastSeen>1500&&t.id!=winnerId);
        if(cyclePending){
            Track t=byId(winnerId);
            return new Result(t!=null&&t.visible?t:null,winner!=null,winner!=null?1f:0f);
        }
        // Retain the selected confirming hand until it stops confirming.
        Track selected=byId(selectedId);
        if(selected==null||!selected.visible||!selected.gate.isConfirming()){
            Track active=null;
            for(Track t:tracks)if(t.visible&&t.gate.isConfirming()&&(active==null||t.gate.progress(now)>active.gate.progress(now)||(t.gate.progress(now)==active.gate.progress(now)&&t.observation.score>active.observation.score)))active=t;
            if(active!=null)selected=active;
            else if(selected==null||!selected.visible){
                selected=null;
                for(Track t:tracks)if(t.visible&&(selected==null||t.observation.score>selected.observation.score))selected=t;
            }
        }
        selectedId=selected==null?-1:selected.id;
        return new Result(selected,false,selected==null?0:selected.gate.progress(now));
    }
    void finishCycle(){
        if(!cyclePending)return;
        cyclePending=false;winnerId=-1;
        for(Track t:tracks)t.gate.suspend();
    }
    void suspend(){
        finishCycle();
        for(Track t:tracks)t.gate.suspend();
    }
    void reset(){tracks.clear();cyclePending=false;winnerId=-1;selectedId=-1;}
}
