package com.example.timestamp;

import android.location.Address;
import android.location.Geocoder;
import android.text.TextUtils;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.IOException;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Uses Android's system Geocoder, matching the location lookup path used by GeoX.
 * No Places or Geocoding web API is called. Requests run off the UI thread.
 */
@CapacitorPlugin(name = "NativeGeocoder")
public class NativeGeocoderPlugin extends Plugin {
    private final ExecutorService executor = Executors.newFixedThreadPool(2, runnable -> {
        Thread thread = new Thread(runnable, "Timestamp-Geocoder");
        thread.setDaemon(true);
        return thread;
    });

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
    }

    @PluginMethod
    public void reverseGeocode(PluginCall call) {
        Double latitude = call.getDouble("latitude");
        Double longitude = call.getDouble("longitude");
        if (latitude == null || longitude == null || !valid(latitude, longitude)) {
            call.reject("Valid latitude and longitude are required");
            return;
        }
        Locale locale = locale(call.getString("language", "th-TH"));
        executor.execute(() -> {
            try {
                if (!Geocoder.isPresent()) throw new IOException("Android Geocoder is unavailable on this device");
                Geocoder geocoder = new Geocoder(getContext(), locale);
                @SuppressWarnings("deprecation")
                List<Address> addresses = geocoder.getFromLocation(latitude, longitude, 1);
                if (addresses == null || addresses.isEmpty()) {
                    JSObject empty = new JSObject();
                    empty.put("found", false);
                    call.resolve(empty);
                    return;
                }
                JSObject result = toResult(addresses.get(0));
                result.put("found", true);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("Reverse geocoding failed", error);
            }
        });
    }

    @PluginMethod
    public void forwardGeocode(PluginCall call) {
        String query = call.getString("query", "").trim();
        if (query.isEmpty()) {
            call.reject("A search query is required");
            return;
        }
        int limit = Math.max(1, Math.min(8, call.getInt("limit", 5)));
        Locale locale = locale(call.getString("language", "th-TH"));
        executor.execute(() -> {
            try {
                if (!Geocoder.isPresent()) throw new IOException("Android Geocoder is unavailable on this device");
                Geocoder geocoder = new Geocoder(getContext(), locale);
                @SuppressWarnings("deprecation")
                List<Address> addresses = geocoder.getFromLocationName(query, limit);
                JSArray results = new JSArray();
                if (addresses != null) {
                    for (Address address : addresses) {
                        if (address != null && valid(address.getLatitude(), address.getLongitude())) {
                            results.put(toResult(address));
                        }
                    }
                }
                JSObject response = new JSObject();
                response.put("results", results);
                call.resolve(response);
            } catch (Exception error) {
                call.reject("Location search failed", error);
            }
        });
    }

    private static JSObject toResult(Address address) {
        String line = address.getMaxAddressLineIndex() >= 0 ? address.getAddressLine(0) : null;
        String feature = clean(address.getFeatureName());
        String display = clean(line);
        if (display == null) display = feature;

        JSObject result = new JSObject();
        result.put("lat", address.getLatitude());
        result.put("lng", address.getLongitude());
        result.put("displayName", display == null ? JSONObject.NULL : display);
        result.put("title", feature == null ? (display == null ? JSONObject.NULL : display) : feature);

        String subdistrict = clean(address.getSubLocality());
        String district = first(clean(address.getSubAdminArea()), clean(address.getLocality()));
        String province = clean(address.getAdminArea());
        if (subdistrict != null || district != null || province != null) {
            JSObject details = new JSObject();
            details.put("subdistrict", subdistrict == null ? JSONObject.NULL : subdistrict);
            details.put("district", district == null ? JSONObject.NULL : district);
            details.put("province", province == null ? JSONObject.NULL : province);
            result.put("details", details);
        } else {
            result.put("details", JSONObject.NULL);
        }
        return result;
    }

    private static Locale locale(String language) {
        Locale parsed = Locale.forLanguageTag(language == null || language.trim().isEmpty() ? "th-TH" : language);
        return parsed.getLanguage().isEmpty() ? new Locale("th", "TH") : parsed;
    }

    private static String clean(String value) {
        return TextUtils.isEmpty(value) ? null : value.trim();
    }

    private static String first(String first, String second) {
        return first != null ? first : second;
    }

    private static boolean valid(double latitude, double longitude) {
        return !Double.isNaN(latitude) && !Double.isInfinite(latitude)
                && !Double.isNaN(longitude) && !Double.isInfinite(longitude)
                && latitude >= -90 && latitude <= 90
                && longitude >= -180 && longitude <= 180;
    }
}
