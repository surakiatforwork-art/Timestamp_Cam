package com.example.timestamp;

import org.junit.Test;
import static org.junit.Assert.*;
import java.util.Arrays;
import java.util.Collections;

public class GestureSessionTest {
    private static GestureSession.Observation hand(String label,float score,String side,float x){
        return new GestureSession.Observation(label,score,side,x,.5f,new float[]{x-.05f,.4f,x+.05f,.6f});
    }
    private static GestureSession.Result frame(GestureSession s,long now,GestureSession.Observation... hands){
        return s.update(Arrays.asList(hands),now);
    }
    @Test public void neutralPoseRearmsWithoutLeavingFrame(){
        GestureSession s=new GestureSession();s.setHoldMs(500);
        GestureSession.Observation palm=hand("Open_Palm",.85f,"Left",.3f);
        GestureSession.Observation fist=hand("Closed_Fist",.92f,"Left",.3f);
        GestureSession.Observation victory=hand("Victory",.85f,"Left",.3f);
        assertFalse(frame(s,0,palm).confirmed);
        assertFalse(frame(s,250,palm).confirmed);
        assertTrue(frame(s,500,palm).confirmed);
        // Even if the user changes pose during countdown, no second shot can queue.
        assertFalse(frame(s,700,fist).confirmed);
        assertFalse(frame(s,1050,fist).confirmed);
        assertFalse(frame(s,1300,victory).confirmed);
        assertFalse(frame(s,1550,victory).confirmed);
        assertFalse(frame(s,1800,victory).confirmed);
        s.finishCycle();
        assertFalse(frame(s,2050,palm).confirmed);
        assertFalse(frame(s,2300,palm).confirmed);
        assertFalse(frame(s,2550,palm).confirmed);
        assertFalse(frame(s,2800,fist).confirmed);
        assertFalse(frame(s,3150,fist).confirmed);
        assertFalse(frame(s,3400,victory).confirmed);
        assertFalse(frame(s,3650,victory).confirmed);
        assertTrue(frame(s,3900,victory).confirmed);
    }
    @Test public void twoHandsIndependentAndOrderChanges(){
        GestureSession s=new GestureSession();s.setHoldMs(500);
        GestureSession.Observation neutral=hand("Closed_Fist",.99f,"Left",.2f);
        GestureSession.Observation trigger=hand("Victory",.70f,"Right",.8f);
        GestureSession.Result first=frame(s,0,neutral,trigger);
        assertEquals("Right",first.track.observation.side);
        int id=first.track.id;
        assertEquals(id,frame(s,250,trigger,neutral).track.id);
        GestureSession.Result confirmed=frame(s,500,neutral,trigger);
        assertTrue(confirmed.confirmed);
        assertEquals(id,confirmed.track.id);
        assertEquals("Victory",confirmed.track.observation.label);
        // A different visible hand cannot steal the countdown ring.
        GestureSession.Observation other=hand("Open_Palm",.99f,"Left",.2f);
        assertEquals(id,frame(s,750,other,trigger).track.id);
        assertNull(frame(s,1000,other).track);
        assertFalse(frame(s,1250,other).confirmed);
        assertFalse(frame(s,1500,other).confirmed);
    }
    @Test public void bothValidOnlyOneShotAndIndependentRelease(){
        GestureSession s=new GestureSession();s.setHoldMs(500);
        GestureSession.Observation left=hand("Open_Palm",.80f,"Left",.2f);
        GestureSession.Observation right=hand("Thumb_Up",.95f,"Right",.8f);
        GestureSession.Observation fist=hand("Closed_Fist",.95f,"Right",.8f);
        frame(s,0,left,right);frame(s,250,right,left);
        GestureSession.Result winner=frame(s,500,left,right);
        assertTrue(winner.confirmed);
        assertEquals("Right",winner.track.observation.side);
        s.finishCycle();
        assertFalse(frame(s,750,left,right).confirmed);
        assertFalse(frame(s,1000,left,right).confirmed);
        assertFalse(frame(s,1250,left,right).confirmed);
        assertFalse(frame(s,1500,left,fist).confirmed);
        assertFalse(frame(s,1850,left,fist).confirmed);
        assertFalse(frame(s,2100,left,right).confirmed);
        assertFalse(frame(s,2350,right,left).confirmed);
        assertTrue(frame(s,2600,left,right).confirmed);
    }
    @Test public void independentHoldCannotCombineSamplesAcrossHands(){
        GestureSession s=new GestureSession();s.setHoldMs(500);
        GestureSession.Observation left=hand("Open_Palm",.8f,"Left",.2f);
        GestureSession.Observation right=hand("Open_Palm",.8f,"Right",.8f);
        GestureSession.Observation leftBad=hand("None",.9f,"Left",.2f);
        GestureSession.Observation rightBad=hand("None",.9f,"Right",.8f);
        assertFalse(frame(s,0,left,rightBad).confirmed);
        assertFalse(frame(s,250,leftBad,right).confirmed);
        assertFalse(frame(s,500,left,rightBad).confirmed);
        assertFalse(frame(s,750,leftBad,right).confirmed);
        assertFalse(frame(s,1000,leftBad,right).confirmed);
        assertTrue(frame(s,1250,leftBad,right).confirmed);
    }
    @Test public void uncertainLabelsAndBriefNeutralDoNotRearm(){
        GestureSession s=new GestureSession();s.setHoldMs(500);
        GestureSession.Observation palm=hand("Open_Palm",.85f,"Left",.3f);
        frame(s,0,palm);frame(s,250,palm);assertTrue(frame(s,500,palm).confirmed);
        s.finishCycle();
        frame(s,750,hand("None",.99f,"Left",.3f));
        frame(s,1100,hand("None",.99f,"Left",.3f));
        frame(s,1350,hand("Closed_Fist",.49f,"Left",.3f));
        frame(s,1700,hand("Closed_Fist",.49f,"Left",.3f));
        frame(s,1950,hand("Closed_Fist",.9f,"Left",.3f));
        frame(s,2100,palm);
        assertFalse(frame(s,2350,palm).confirmed);
        assertFalse(frame(s,2600,palm).confirmed);
        // Genuine release by absence still works.
        frame(s,2850);frame(s,3200);
        assertFalse(frame(s,3450,palm).confirmed);
        assertFalse(frame(s,3700,palm).confirmed);
        assertTrue(frame(s,3950,palm).confirmed);
    }
    @Test public void suspendDoesNotForgetLatchOrHandIdentity(){
        GestureSession s=new GestureSession();s.setHoldMs(500);
        GestureSession.Observation palm=hand("Open_Palm",.85f,"Left",.1f);
        frame(s,0,palm);frame(s,250,palm);assertTrue(frame(s,500,palm).confirmed);
        s.suspend();
        GestureSession.Observation moved=hand("Open_Palm",.85f,"Left",.9f);
        assertFalse(frame(s,2000,moved).confirmed);
        assertFalse(frame(s,2250,moved).confirmed);
        assertFalse(frame(s,2500,moved).confirmed);
    }

    @Test public void configuredHoldAppliesToBothHandsAndNewTracks(){
        GestureSession s=new GestureSession();s.setHoldMs(200);
        GestureSession.Observation left=hand("None",.95f,"Left",.2f);
        GestureSession.Observation right=hand("Victory",.9f,"Right",.8f);
        assertFalse(frame(s,0,left,right).confirmed);
        assertFalse(frame(s,199,right,left).confirmed);
        assertTrue(frame(s,200,left,right).confirmed);
        s.finishCycle();s.setHoldMs(1000);
        GestureSession.Observation fist=hand("Closed_Fist",.9f,"Right",.8f);
        frame(s,400,left,fist);frame(s,750,left,fist);
        assertFalse(frame(s,900,left,right).confirmed);
        assertFalse(frame(s,1400,right,left).confirmed);
        assertTrue(frame(s,1900,left,right).confirmed);
    }
}
