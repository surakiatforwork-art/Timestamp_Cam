package com.example.timestamp;
import android.content.Intent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name="NativeCameraLab")
public final class NativeCameraLabPlugin extends Plugin {
    @PluginMethod public void open(PluginCall call){
        getActivity().runOnUiThread(()->{
            try{
                getActivity().startActivity(new Intent(getActivity(),NativeCameraLabActivity.class));
                call.resolve();
            }catch(Exception e){call.reject("Cannot open native camera test",e);}
        });
    }
}
