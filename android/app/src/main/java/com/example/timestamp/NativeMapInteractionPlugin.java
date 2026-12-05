package com.example.timestamp;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Enables direct touch only for the app's dedicated, unobstructed map viewport. */
@CapacitorPlugin(name="NativeMapInteraction")
public class NativeMapInteractionPlugin extends Plugin {
    @PluginMethod public void setDirectTouch(PluginCall call) {
        String id=call.getString("id","");
        boolean enabled=Boolean.TRUE.equals(call.getBoolean("enabled",false));
        getActivity().runOnUiThread(()->{
            boolean active=getActivity() instanceof MainActivity &&
                ((MainActivity)getActivity()).setDirectMapTouch(id,enabled);
            JSObject result=new JSObject();result.put("active",active);call.resolve(result);
        });
    }
}
