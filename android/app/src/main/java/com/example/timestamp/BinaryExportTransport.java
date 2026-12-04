package com.example.timestamp;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import android.util.Log;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.JavaScriptReplyProxy;
import org.json.JSONObject;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** App-local, main-frame-only binary export. No HTTP server or external file access. */
final class BinaryExportTransport implements AutoCloseable{
    static final String NAME="timestampExportBinary";
    static final int MAX_BYTES=32*1024*1024;
    private final Context context;
    private final WebView webView;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor writer=new ThreadPoolExecutor(1,1,0,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(2));
    private boolean installed=false;
    BinaryExportTransport(Context context,WebView webView){
        this.context=context.getApplicationContext();this.webView=webView;
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)||!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER))return;
        try{
            WebViewCompat.addWebMessageListener(webView,NAME,Collections.singleton("https://localhost"),(view,message,origin,isMainFrame,reply)->{
                if(!isMainFrame||!"https".equals(origin.getScheme())||!"localhost".equals(origin.getHost())||message.getType()!=WebMessageCompat.TYPE_ARRAY_BUFFER)return;
                receive(message.getArrayBuffer(),reply);
            });
            installed=true;Log.i("TimestampExport","Binary transport available");
        }catch(Exception error){Log.w("TimestampExport","Binary transport unavailable",error);}
    }
    static final class Packet{
        final String id,name,mime;
        final int offset,length;
        Packet(String id,String name,String mime,int offset,int length){this.id=id;this.name=name;this.mime=mime;this.offset=offset;this.length=length;}
    }
    static Packet parse(byte[] bytes)throws Exception{
        if(bytes==null||bytes.length<8||bytes.length>MAX_BYTES+1028)throw new IllegalArgumentException("Invalid binary image");
        int header=ByteBuffer.wrap(bytes,0,4).getInt();
        if(header<=0||header>1024||header>=bytes.length-4)throw new IllegalArgumentException("Invalid image header");
        JSONObject info=new JSONObject(new String(bytes,4,header,StandardCharsets.UTF_8));
        String id=info.getString("id"),name=info.getString("displayName"),mime=info.getString("mimeType");
        int offset=4+header,length=bytes.length-offset;
        if(!id.matches("[a-zA-Z0-9-]{1,80}")||!name.matches("(TS|RAW)_[0-9]{8}_[0-9]{6}_[0-9]{3,8}\\.(jpg|png)")||length>MAX_BYTES||info.getInt("size")!=length)throw new IllegalArgumentException("Invalid export metadata");
        boolean jpeg="image/jpeg".equals(mime)&&name.endsWith(".jpg")&&length>=3&&(bytes[offset]&255)==255&&(bytes[offset+1]&255)==216&&(bytes[offset+2]&255)==255;
        boolean png="image/png".equals(mime)&&name.endsWith(".png")&&length>=8&&(bytes[offset]&255)==137&&bytes[offset+1]==80&&bytes[offset+2]==78&&bytes[offset+3]==71&&bytes[offset+4]==13&&bytes[offset+5]==10&&bytes[offset+6]==26&&bytes[offset+7]==10;
        if(!jpeg&&!png)throw new IllegalArgumentException("Image format mismatch");
        return new Packet(id,name,mime,offset,length);
    }
    private void receive(byte[] bytes,JavaScriptReplyProxy reply){
        Packet packet;
        try{packet=parse(bytes);}catch(Exception error){Log.w("TimestampExport","Rejected invalid binary export");return;}
        try{
            writer.execute(()->{
                long start=android.os.SystemClock.elapsedRealtime();
                try{
                    Uri uri=MediaStorePlugin.publish(context,bytes,packet.offset,packet.length,packet.name,packet.mime);
                    Log.i("TimestampExport","Binary save "+(packet.length/1024)+"KB "+(android.os.SystemClock.elapsedRealtime()-start)+"ms");
                    respond(reply,packet.id,uri.toString(),null);
                }catch(Exception error){respond(reply,packet.id,null,"Unable to publish image");}
            });
        }catch(java.util.concurrent.RejectedExecutionException error){respond(reply,packet.id,null,"Export queue busy");}
    }
    private void respond(JavaScriptReplyProxy reply,String id,String uri,String error){
        main.post(()->{try{
            JSONObject result=new JSONObject().put("id",id);
            if(uri!=null)result.put("uri",uri);else result.put("error",error);
            reply.postMessage(result.toString());
        }catch(Exception ignored){}});
    }
    @Override public void close(){
        if(installed)try{WebViewCompat.removeWebMessageListener(webView,NAME);}catch(Exception ignored){}
        writer.shutdown();
    }
}
