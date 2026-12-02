package com.example.timestamp;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.os.Build;
import android.util.Range;
import android.util.Size;
import android.util.SizeF;
import android.view.SurfaceHolder;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Public camera metadata only: never opens cameras, captures frames, or probes hidden IDs. */
@CapacitorPlugin(name="CameraCapabilities")
public final class CameraCapabilitiesPlugin extends Plugin {
    private static final int SCHEMA=1;
    private static final long TTL=7L*24*60*60*1000;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private SharedPreferences cache(){return getContext().getSharedPreferences("camera_capabilities_v1",Context.MODE_PRIVATE);}
    private String cacheKey(){return SCHEMA+"|ordered-v2|"+Build.FINGERPRINT+"|"+Build.VERSION.SDK_INT+"|"+Build.VERSION.INCREMENTAL;}
    private static void number(JSONObject o,String key,Number n)throws Exception {
        if(n!=null && Double.isFinite(n.doubleValue()))o.put(key,n);
    }
    private static JSONObject describe(String id, CameraCharacteristics c, String parent)throws Exception {
        JSONObject o=new JSONObject();
        o.put("id",id);
        if(parent!=null)o.put("parentId",parent);
        Integer face=c.get(CameraCharacteristics.LENS_FACING);
        o.put("facing",face==null?"unknown":face==CameraCharacteristics.LENS_FACING_BACK?"environment":face==CameraCharacteristics.LENS_FACING_FRONT?"user":"external");
        number(o,"hardwareLevel",c.get(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL));
        o.put("flash",Boolean.TRUE.equals(c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE)));
        JSONArray focal=new JSONArray();
        float[] lengths=c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
        if(lengths!=null)for(float f:lengths)if(Float.isFinite(f)&&f>0)focal.put((double)f);
        o.put("focalLengthsMm",focal);
        SizeF sensor=c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
        Size pixels=c.get(CameraCharacteristics.SENSOR_INFO_PIXEL_ARRAY_SIZE);
        Rect active=c.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
        if(sensor!=null&&sensor.getWidth()>0&&sensor.getHeight()>0){
            double w=sensor.getWidth(),h=sensor.getHeight();
            if(pixels!=null&&active!=null&&pixels.getWidth()>0&&pixels.getHeight()>0&&active.width()>0&&active.height()>0){
                w*=Math.min(1.0,(double)active.width()/pixels.getWidth());
                h*=Math.min(1.0,(double)active.height()/pixels.getHeight());
            }
            number(o,"sensorWidthMm",w);number(o,"sensorHeightMm",h);
        }
        if(Build.VERSION.SDK_INT>=30){
            Range<Float> zoom=c.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
            if(zoom!=null){number(o,"zoomMin",zoom.getLower());number(o,"zoomMax",zoom.getUpper());}
        }
        if(!o.has("zoomMax")){
            Float z=c.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
            if(z!=null&&z>=1){o.put("zoomMin",1);number(o,"zoomMax",z);}
        }
        JSONArray af=new JSONArray();
        int[] modes=c.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES);
        if(modes!=null)for(int m:modes)af.put(m);
        o.put("afModes",af);
        JSONArray fps=new JSONArray();
        Range<Integer>[] ranges=c.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
        if(ranges!=null)for(Range<Integer> r:ranges)fps.put(new JSONArray().put(r.getLower()).put(r.getUpper()));
        o.put("fpsRanges",fps);
        StreamConfigurationMap map=c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
        if(map!=null){
            o.put("previewSizes",sizes(map.getOutputSizes(SurfaceHolder.class)));
            o.put("jpegSizes",sizes(map.getOutputSizes(ImageFormat.JPEG)));
        }else{o.put("previewSizes",new JSONArray());o.put("jpegSizes",new JSONArray());}
        JSONArray physical=new JSONArray();
        if(Build.VERSION.SDK_INT>=28){
            List<String> ids=new ArrayList<>(c.getPhysicalCameraIds());Collections.sort(ids);
            for(String p:ids)physical.put(p);
        }
        o.put("physicalIds",physical);
        return o;
    }
    private static JSONArray sizes(Size[] items){
        JSONArray result=new JSONArray();
        if(items!=null)for(Size s:items)result.put(new JSONArray().put(s.getWidth()).put(s.getHeight()));
        return result;
    }
    @PluginMethod public void scan(PluginCall call){
        boolean force=Boolean.TRUE.equals(call.getBoolean("force",false));
        worker.execute(()->{
            try{
                if(getContext().checkSelfPermission(Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){
                    call.reject("Camera permission required");return;
                }
                SharedPreferences pref=cache();
                long now=System.currentTimeMillis();
                long age=now-pref.getLong("time",0);
                if(!force&&cacheKey().equals(pref.getString("key",""))&&age>=0&&age<TTL){
                    try{
                        JSObject cached=new JSObject(pref.getString("inventory",""));
                        if(cached.getInt("schema")==SCHEMA&&cached.has("cameras")&&cached.has("physical")){
                            cached.put("cached",true);call.resolve(cached);return;
                        }
                    }catch(Exception ignored){}
                }
                CameraManager manager=(CameraManager)getContext().getSystemService(Context.CAMERA_SERVICE);
                if(manager==null)throw new IllegalStateException("Camera service unavailable");
                JSONArray cameras=new JSONArray(),physical=new JSONArray(),warnings=new JSONArray();
                String[] ids=manager.getCameraIdList();
                // Preserve CameraManager enumeration order for indexed Chromium labels.
                for(String id:ids){
                    try{
                        CameraCharacteristics c=manager.getCameraCharacteristics(id);
                        cameras.put(describe(id,c,null));
                        if(Build.VERSION.SDK_INT>=28)for(String child:c.getPhysicalCameraIds()){
                            try{physical.put(describe(child,manager.getCameraCharacteristics(child),id));}
                            catch(Exception e){warnings.put("Physical metadata unavailable for "+id+"/"+child);}
                        }
                    }catch(Exception e){warnings.put("Metadata unavailable for "+id);}
                }
                JSObject result=new JSObject();
                result.put("schema",SCHEMA);result.put("scannedAt",now);
                result.put("cached",false);result.put("publicIds",new JSONArray(Arrays.asList(ids)));
                result.put("cameras",cameras);result.put("physical",physical);result.put("warnings",warnings);
                // Partial inventories are reported but never retained as valid cache.
                if(warnings.length()==0){
                    pref.edit().putString("key",cacheKey()).putLong("time",now).putString("inventory",result.toString()).apply();
                }else{pref.edit().clear().apply();}
                call.resolve(result);
            }catch(Exception e){call.reject("Camera capabilities unavailable");}
        });
    }
    @PluginMethod public void invalidate(PluginCall call){
        worker.execute(()->{cache().edit().clear().apply();call.resolve();});
    }
    @Override protected void handleOnDestroy(){worker.shutdownNow();}
}
