package com.example.timestamp;

import android.content.ContentResolver;
import android.content.Context;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "MediaStore")
public class MediaStorePlugin extends Plugin {
    // Serialize disk publication, but leave the Capacitor bridge responsive
    // while encoding/decoding and writing a full-resolution image.
    private final ExecutorService writer=Executors.newSingleThreadExecutor();
    @Override protected void handleOnDestroy(){writer.shutdown();}
    @PluginMethod
    public void saveImage(PluginCall call) {
        String data = call.getString("data");
        String displayName = call.getString("displayName", "Timestamp.jpg");
        String mimeType = call.getString("mimeType", "image/jpeg");

        if (data == null || data.isEmpty()) {
            call.reject("Image data is required");
            return;
        }

        writer.execute(()->writeImage(call,data,displayName,mimeType));
    }
    private void writeImage(PluginCall call,String data,String displayName,String mimeType){
        try {
            byte[] bytes=Base64.decode(data,Base64.DEFAULT);
            Uri uri=publish(getContext(),bytes,0,bytes.length,displayName,mimeType);
            JSObject result=new JSObject();result.put("uri",uri.toString());call.resolve(result);
        }catch(Exception error){call.reject("Unable to save image to gallery",error);}
    }
    // Shared by legacy Base64 and local binary transport. Success is returned
    // only after the media row is published; failures remove only our own row.
    static Uri publish(Context context,byte[] bytes,int offset,int length,String displayName,String mimeType)throws IOException{
        if(length<=0||offset<0||offset>bytes.length-length)throw new IOException("Empty or invalid image");
        ContentResolver resolver=context.getContentResolver();
        Uri uri=null;
        try{
            ContentValues values=new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME,displayName);
            values.put(MediaStore.Images.Media.MIME_TYPE,mimeType);
            if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.Q){
                values.put(MediaStore.Images.Media.RELATIVE_PATH,"Pictures/Timestamp");
                values.put(MediaStore.Images.Media.IS_PENDING,1);
            }
            uri=resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,values);
            if(uri==null)throw new IOException("Unable to create image in MediaStore");
            try(OutputStream output=resolver.openOutputStream(uri)){
                if(output==null)throw new IOException("Unable to open image output stream");
                output.write(bytes,offset,length);
            }
            if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.Q){
                ContentValues complete=new ContentValues();complete.put(MediaStore.Images.Media.IS_PENDING,0);
                if(resolver.update(uri,complete,null,null)<1)throw new IOException("Unable to publish image");
            }
            return uri;
        }catch(Exception error){
            if(uri!=null)try{resolver.delete(uri,null,null);}catch(Exception ignored){}
            if(error instanceof IOException)throw (IOException)error;
            throw new IOException("Unable to save image",error);
        }
    }
}
