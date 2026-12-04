package com.example.timestamp;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.core.app.ActivityScenario;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.webkit.WebViewFeature;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import static org.junit.Assert.*;

/** Only synthetic fixture media; never opens, updates or deletes the library DB. */
@RunWith(AndroidJUnit4.class)
public class ExportTransportBenchmarkTest {
    private String eval(ActivityScenario<MainActivity> scenario,String script)throws Exception{
        String[] result=new String[1];CountDownLatch done=new CountDownLatch(1);
        scenario.onActivity(a->a.getBridge().getWebView().evaluateJavascript(script,value->{result[0]=value;done.countDown();}));
        assertTrue("WebView evaluation timed out",done.await(15,TimeUnit.SECONDS));return result[0];
    }
    private String stringResult(String raw)throws Exception{
        if(raw==null||"null".equals(raw))return null;
        return new JSONArray("["+raw+"]").getString(0);
    }
    private String hex(byte[] data){
        StringBuilder b=new StringBuilder();for(byte v:data)b.append(String.format(java.util.Locale.ROOT,"%02x",v&255));return b.toString();
    }
    @Test public void identicalSyntheticJpegThroughBothProductionTransports()throws Exception{
        org.junit.Assume.assumeTrue(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER));
        Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        ContentResolver resolver=context.getContentResolver();
        // Exact filenames dedicated to this test; cleanup is restricted to the
        // returned media URIs (or these unique names if a reply is interrupted).
        String prefix=String.format(java.util.Locale.ROOT,"TS_20991231_%06d_",System.currentTimeMillis()%1000000);
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            boolean ready=false;
            for(int i=0;i<30;i++){
                String v=eval(scenario,"document.readyState==='complete' && !!window.Capacitor?.Plugins?.MediaStore && !!window.timestampExportBinary");
                if("true".equals(v)){ready=true;break;}
                Thread.sleep(250);
            }
            assertTrue("Production binary WebView channel not injected",ready);
            String js="window.__exportBench={rows:[],done:false};(async()=>{try{"
                +"const c=document.createElement('canvas');c.width=1920;c.height=2560;const ctx=c.getContext('2d');const im=ctx.createImageData(c.width,c.height);let seed=12345;"
                +"for(let i=0;i<im.data.length;i+=4){seed=(Math.imul(seed,1664525)+1013904223)>>>0;im.data[i]=seed>>>24;im.data[i+1]=(seed>>>17)&255;im.data[i+2]=(seed>>>9)&255;im.data[i+3]=255;}ctx.putImageData(im,0,0);"
                +"const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.92));c.width=c.height=0;"
                +"const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());window.__exportBench.sha=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');window.__exportBench.bytes=blob.size;"
                +"const legacy=async name=>{const data=await new Promise((r,j)=>{const reader=new FileReader();reader.onload=()=>r(String(reader.result).split(',')[1]);reader.onerror=j;reader.readAsDataURL(blob);});return (await Capacitor.Plugins.MediaStore.saveImage({data,displayName:name,mimeType:blob.type})).uri;};"
                +"const binary=async(name,id)=>{const header=new TextEncoder().encode(JSON.stringify({id,displayName:name,mimeType:blob.type,size:blob.size}));const prefix=new Uint8Array(4);new DataView(prefix.buffer).setUint32(0,header.length);const data=await new Blob([prefix,header,blob]).arrayBuffer();return new Promise((resolve,reject)=>{const channel=window.timestampExportBinary;channel.onmessage=e=>{const r=JSON.parse(e.data);if(r.id===id){if(r.uri)resolve(r.uri);else reject(Error(r.error));}};channel.postMessage(data);});};"
                +"for(let i=0;i<8;i++){const mode=i%2?'binary':'legacy';const name='"+prefix+"'+String(i+1).padStart(3,'0')+'.jpg';const start=performance.now();const uri=mode==='binary'?await binary(name,'bench-'+i):await legacy(name);window.__exportBench.rows.push({mode,uri,ms:performance.now()-start});}"
                +"}catch(e){window.__exportBench.error=String(e);}finally{window.__exportBench.done=true;}})();";
            eval(scenario,js);
            JSONObject result=null;
            for(int i=0;i<100;i++){
                String raw=stringResult(eval(scenario,"JSON.stringify(window.__exportBench||{})"));
                if(raw!=null){result=new JSONObject(raw);if(result.optBoolean("done"))break;}
                Thread.sleep(300);
            }
            assertNotNull(result);assertTrue("Benchmark did not finish",result.optBoolean("done"));
            assertFalse(result.optString("error"),result.has("error"));
            JSONArray rows=result.getJSONArray("rows");assertEquals(8,rows.length());
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);Uri uri=Uri.parse(row.getString("uri"));
                MessageDigest sha=MessageDigest.getInstance("SHA-256");
                try(InputStream in=resolver.openInputStream(uri)){
                    assertNotNull(in);byte[] buffer=new byte[65536];int n;while((n=in.read(buffer))!=-1)sha.update(buffer,0,n);
                }
                assertEquals(result.getString("sha"),hex(sha.digest()));
            }
            Log.i("TimestampExportBench","EXPORT_NATIVE_BENCH "+result.toString());
        }finally{
            // These names were generated exclusively by this test. Do not
            // touch the user's gallery, photo records, settings or other files.
            Uri collection=android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
            for(int i=1;i<=8;i++){
                String name=prefix+String.format(java.util.Locale.ROOT,"%03d.jpg",i);
                try(android.database.Cursor cursor=resolver.query(collection,new String[]{"_id"},"_display_name=?",new String[]{name},null)){
                    if(cursor!=null)while(cursor.moveToNext())resolver.delete(android.content.ContentUris.withAppendedId(collection,cursor.getLong(0)),null,null);
                }
            }
        }
    }
}
