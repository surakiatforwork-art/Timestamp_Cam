package com.example.timestamp;
import org.junit.Test;
import static org.junit.Assert.*;

public class GestureGateTest {
    @Test public void holdAndRelease(){
        GestureGate g=new GestureGate();g.setHoldMs(500);g.setConfidencePercent(55);
        assertFalse(g.update("Open_Palm",.95f,0,true));
        assertFalse(g.update("Open_Palm",.95f,180,true));
        assertFalse(g.update("Open_Palm",.95f,360,true));
        assertTrue(g.update("Open_Palm",.95f,540,true));
        assertFalse(g.update("Open_Palm",.95f,720,true));
        assertFalse(g.update("Victory",.95f,900,true));
        assertFalse(g.update("None",0,1080,false));
        assertFalse(g.update("None",0,1440,false));
        assertFalse(g.update("Victory",.95f,1620,true));
        assertFalse(g.update("Victory",.95f,1800,true));
        assertTrue(g.update("Victory",.95f,2160,true));
    }
    @Test public void unstableAndLowScoreNeverConfirm(){
        GestureGate g=new GestureGate();g.setHoldMs(500);g.setConfidencePercent(55);
        assertFalse(g.update("Thumb_Up",.54f,0,true));
        assertFalse(g.update("Thumb_Up",.95f,180,true));
        assertFalse(g.update("Open_Palm",.95f,360,true));
        assertFalse(g.update("Open_Palm",.95f,540,true));
        assertFalse(g.update("Open_Palm",.95f,1400,true));
        assertFalse(g.update("Open_Palm",.95f,1580,true));
        assertFalse(g.update("Closed_Fist",1,1760,true));
    }
    @Test public void resetClearsHistory(){
        GestureGate g=new GestureGate();g.setHoldMs(500);g.setConfidencePercent(55);
        g.update("Thumb_Up",1,0,true);g.update("Thumb_Up",1,200,true);assertTrue(g.update("Thumb_Up",1,500,true));g.reset();
        assertFalse(g.update("Thumb_Up",1,700,true));
        assertFalse(g.update("Thumb_Up",1,900,true));
        assertTrue(g.update("Thumb_Up",1,1200,true));
    }
    @Test public void thresholdAndConfidenceFluctuation(){
        GestureGate g=new GestureGate();g.setHoldMs(500);g.setConfidencePercent(55);
        assertFalse(g.update("Open_Palm",.54f,0,true));
        assertFalse(g.update("Open_Palm",.55f,180,true));
        assertFalse(g.update("Open_Palm",.64f,360,true));
        assertFalse(g.update("Open_Palm",.61f,540,true));
        assertTrue(g.update("Open_Palm",.55f,720,true));
        assertFalse(g.update("Open_Palm",.20f,900,true));
        assertFalse(g.update("None",0,1260,true));
        assertFalse(g.update("Open_Palm",.95f,1440,true));
        assertFalse(g.update("Open_Palm",.95f,1620,true));
        assertFalse(g.update("Open_Palm",.95f,1980,true));
        assertFalse(g.update("None",0,2160,false));
        assertFalse(g.update("Open_Palm",.95f,2340,true));
        assertFalse(g.update("None",0,2520,false));
        assertFalse(g.update("None",0,2880,false));
        assertFalse(g.update("Open_Palm",.55f,3060,true));
        assertFalse(g.update("Open_Palm",.55f,3240,true));
        assertTrue(g.update("Open_Palm",.55f,3600,true));
    }
    @Test public void suspendDoesNotRearmHeldHand(){
        GestureGate g=new GestureGate();g.setHoldMs(500);g.setConfidencePercent(55);
        assertFalse(g.update("Open_Palm",.7f,0,true));
        assertFalse(g.update("Open_Palm",.7f,250,true));
        assertEquals(.5f,g.progress(250),.01f);
        assertTrue(g.update("Open_Palm",.7f,500,true));
        g.suspend();
        assertFalse(g.update("Open_Palm",.9f,1000,true));
        assertFalse(g.update("Open_Palm",.9f,1250,true));
        assertFalse(g.update("Open_Palm",.9f,1500,true));
        assertFalse(g.update("None",0,1600,false));
        assertFalse(g.update("None",0,2000,false));
        assertFalse(g.update("Open_Palm",.7f,2200,true));
        assertFalse(g.update("Open_Palm",.7f,2450,true));
        assertTrue(g.update("Open_Palm",.7f,2700,true));
    }

    @Test public void configurableConfidenceLimitsAndHold(){
        GestureGate g=new GestureGate();g.setHoldMs(500);g.setConfidencePercent(55);
        g.setConfidencePercent(20);
        assertFalse(g.update("Open_Palm",.19f,0,true));
        assertFalse(g.isConfirming());
        assertFalse(g.update("Open_Palm",.20f,100,true));
        assertFalse(g.update("Open_Palm",.20f,350,true));
        assertTrue(g.update("Open_Palm",.20f,600,true));
        g.reset();g.setConfidencePercent(90);
        assertFalse(g.update("Victory",.89f,0,true));
        assertFalse(g.isConfirming());
        assertFalse(g.update("Victory",.90f,100,true));
        assertFalse(g.update("Victory",.90f,350,true));
        assertTrue(g.update("Victory",.90f,600,true));
        assertEquals(20,GestureGate.clampConfidence(0));
        assertEquals(90,GestureGate.clampConfidence(100));
    }
    @Test public void thresholdChangeRestartsHoldButPreservesLatch(){
        GestureGate g=new GestureGate();g.setHoldMs(500);g.setConfidencePercent(55);
        g.update("Open_Palm",.70f,0,true);g.update("Open_Palm",.70f,250,true);
        g.setConfidencePercent(65);
        assertFalse(g.isConfirming());
        assertFalse(g.update("Open_Palm",.70f,500,true));
        assertFalse(g.update("Open_Palm",.70f,750,true));
        assertTrue(g.update("Open_Palm",.70f,1000,true));
        g.setConfidencePercent(20);
        assertFalse(g.update("Open_Palm",.95f,1250,true));
        assertFalse(g.update("Open_Palm",.95f,1500,true));
        assertFalse(g.update("Open_Palm",.95f,1750,true));
    }

    @Test public void neutralReleaseIsDeliberateAndIndependentOfConfidenceThreshold(){
        GestureGate g=new GestureGate();g.setHoldMs(500);g.setConfidencePercent(55);
        g.setConfidencePercent(90);
        g.update("Victory",.95f,0,true);g.update("Victory",.95f,250,true);
        assertTrue(g.update("Victory",.95f,500,true));
        assertFalse(g.update("Closed_Fist",.65f,750,true));
        assertFalse(g.update("Closed_Fist",.65f,1100,true));
        assertFalse(g.isLatched());
        assertFalse(g.update("Thumb_Up",.95f,1350,true));
        assertFalse(g.update("Thumb_Up",.95f,1600,true));
        assertTrue(g.update("Thumb_Up",.95f,1850,true));
    }

    @Test public void configurableHoldUsesRealTimeAndProgress(){
        GestureGate g=new GestureGate();
        assertFalse(g.update("Open_Palm",.9f,0,true));
        assertFalse(g.update("Open_Palm",.9f,150,true));
        assertEquals(.5f,g.progress(150),.001f);
        assertFalse(g.update("Open_Palm",.9f,299,true));
        assertTrue(g.update("Open_Palm",.9f,300,true));
        g.reset();g.setHoldMs(200);
        assertFalse(g.update("Victory",.9f,0,true));
        assertFalse(g.update("Victory",.9f,199,true));
        assertTrue(g.update("Victory",.9f,200,true));
        g.reset();g.setHoldMs(1000);
        assertFalse(g.update("Thumb_Up",.9f,0,true));
        assertFalse(g.update("Thumb_Up",.9f,500,true));
        assertEquals(.5f,g.progress(500),.001f);
        assertFalse(g.update("Thumb_Up",.9f,999,true));
        assertTrue(g.update("Thumb_Up",.9f,1000,true));
        assertEquals(200,GestureGate.clampHoldMs(0));
        assertEquals(1000,GestureGate.clampHoldMs(2000));
        g.setHoldMs(200);assertTrue(g.isLatched());
        assertFalse(g.update("Thumb_Up",.9f,1200,true));
    }
}
