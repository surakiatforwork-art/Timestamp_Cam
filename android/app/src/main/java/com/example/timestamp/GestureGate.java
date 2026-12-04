package com.example.timestamp;

/** Time-based confirmation; one event per held gesture, release before rearming. */
final class GestureGate {
    static final int DEFAULT_CONFIDENCE_PERCENT=35;
    static int clampConfidence(int percent){return Math.max(20,Math.min(90,percent));}
    static final int DEFAULT_HOLD_MS=300;
    static int clampHoldMs(int ms){return Math.max(200,Math.min(1000,ms));}
    private int holdMs=DEFAULT_HOLD_MS;
    void setHoldMs(int ms){
        int next=clampHoldMs(ms);
        if(next==holdMs)return;
        holdMs=next;suspend();
    }
    private int confidencePercent=DEFAULT_CONFIDENCE_PERCENT;
    void setConfidencePercent(int percent){
        int next=clampConfidence(percent);
        if(next==confidencePercent)return;
        confidencePercent=next;
        // A new threshold starts a fresh hold without rearming a latched hand.
        suspend();
    }
    private String candidate="";
    private long since=-1,lastSeen=-1,releaseSince=-1;
    private int samples;
    private boolean latched;
    static boolean supported(String name){return "Open_Palm".equals(name)||"Victory".equals(name)||"Thumb_Up".equals(name);}
    boolean update(String name,float score,long now,boolean handPresent){
        if(lastSeen>=0&&now-lastSeen>700){candidate="";since=-1;samples=0;releaseSince=-1;}
        lastSeen=now;
        // A deliberate non-shutter pose can release without losing hand tracking.
        // A low-confidence shutter pose or unknown label is not a release.
        if(!handPresent||neutral(name,score)){
            candidate="";since=-1;samples=0;
            if(releaseSince<0)releaseSince=now;
            if(now-releaseSince>=350)latched=false;
            return false;
        }
        releaseSince=-1;
        if(latched)return false;
        if(!supported(name)||!Float.isFinite(score)||score<confidencePercent/100f){
            candidate="";since=-1;samples=0;
            return false;
        }
        if(!name.equals(candidate)){candidate=name;since=now;samples=1;return false;}
        samples++;
        if(samples>=2&&now-since>=holdMs){latched=true;return true;}
        return false;
    }
    static boolean neutral(String name,float score){
        return Float.isFinite(score)&&score>=.50f&&("Closed_Fist".equals(name)||"Pointing_Up".equals(name)||"Thumb_Down".equals(name)||"ILoveYou".equals(name));
    }
    void latch(){latched=true;suspend();}
    boolean isLatched(){return latched;}
    boolean isConfirming(){return !latched&&since>=0;}
    float progress(long now){
        if(latched||since<0)return 0f;
        return Math.max(0f,Math.min(.96f,(now-since)/(float)holdMs));
    }
    void suspend(){candidate="";since=-1;lastSeen=-1;releaseSince=-1;samples=0;}
    void reset(){candidate="";since=-1;lastSeen=-1;releaseSince=-1;samples=0;latched=false;}
}
