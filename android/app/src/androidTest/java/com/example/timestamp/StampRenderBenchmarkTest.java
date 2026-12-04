package com.example.timestamp;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.core.app.ActivityScenario;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.json.JSONArray;
import org.json.JSONObject;
import android.util.Log;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class StampRenderBenchmarkTest {
    @Test public void productionRendererOnWebView()throws Exception{
        // This benchmark is opt-in: ordinary builds exclude its synthetic page.
        try(java.io.InputStream in=androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().getTargetContext().getAssets().open("public/tests/native-stamp-bench.html")){}
        catch(java.io.FileNotFoundException missing){org.junit.Assume.assumeNoException("Build with TIMESTAMP_STAMP_BENCH=1",missing);}

        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->a.getBridge().getWebView().loadUrl("https://localhost/tests/native-stamp-bench.html"));
            JSONObject result=null;
            for(int i=0;i<160;i++){
                String[] value=new String[1];CountDownLatch done=new CountDownLatch(1);
                scenario.onActivity(a->a.getBridge().getWebView().evaluateJavascript("JSON.stringify(window.__stampBench||{})",r->{value[0]=r;done.countDown();}));
                // Navigation can discard an outstanding evaluateJavascript callback.
                if(!done.await(3,TimeUnit.SECONDS))continue;
                if(value[0]!=null&&!"null".equals(value[0])){
                    result=new JSONObject(new JSONArray("["+value[0]+"]").getString(0));
                    if(result.optBoolean("done"))break;
                }
                Thread.sleep(500);
            }
            assertNotNull(result);
            Log.i("TimestampStampBench","STAMP_BENCH "+result);
            assertTrue("Benchmark did not finish",result.optBoolean("done"));
            assertFalse(result.optString("error"),result.has("error"));
            assertEquals(6,result.getJSONArray("rows").length());
            assertTrue(result.getDouble("changed")/result.getDouble("channels")<.002);
            assertTrue(result.getInt("max")<=20);
        }
    }
}
