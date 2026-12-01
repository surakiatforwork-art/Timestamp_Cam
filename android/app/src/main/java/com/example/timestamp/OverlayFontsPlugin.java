package com.example.timestamp;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Typeface;
import android.graphics.fonts.Font;
import android.graphics.fonts.SystemFonts;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Local font picker. Only OS-enumerated fonts or explicit SAF selections may be read. */
@CapacitorPlugin(name = "OverlayFonts")
public class OverlayFontsPlugin extends Plugin {
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    private static final int MAX_IMPORTED = 12;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private static class Entry {
        final String id, label;
        final File file;
        Entry(String id, String label, File file) { this.id = id; this.label = label; this.file = file; }
    }

    private File importedDir() { return new File(getContext().getFilesDir(), "overlay_fonts"); }
    private android.content.SharedPreferences labels() {
        return getContext().getSharedPreferences("overlay_font_labels", 0);
    }
    private static String sha256(byte[] bytes) throws Exception {
        StringBuilder out = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes))
            out.append(String.format(Locale.ROOT, "%02x", b & 255));
        return out.toString();
    }
    private static boolean allowed(File f) {
        if (f == null || !f.isFile() || !f.canRead() || f.length() <= 0 || f.length() > MAX_BYTES) return false;
        String name = f.getName().toLowerCase(Locale.ROOT);
        return name.endsWith(".ttf") || name.endsWith(".otf");
    }
    private static String cleanLabel(String name) {
        String clean = name.replaceAll("[\\p{Cntrl}]", "").replaceFirst("(?i)\\.(ttf|otf)$", "").trim();
        return clean.isEmpty() ? "Font" : clean.substring(0, Math.min(100, clean.length()));
    }
    private List<Entry> entries() throws Exception {
        Map<String, Entry> found = new LinkedHashMap<>();
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                for (Font font : SystemFonts.getAvailableFonts()) {
                    File f = font.getFile();
                    if (font.getTtcIndex() != 0 || !allowed(f)) continue;
                    String id = "sys-" + sha256(f.getCanonicalPath().getBytes(StandardCharsets.UTF_8));
                    found.put(id, new Entry(id, cleanLabel(f.getName()), f));
                }
            } catch (Exception ignored) {
                // OEM font providers can expose no readable files; imported fonts still work.
            }
        }
        File[] imported = importedDir().listFiles();
        if (imported != null) for (File f : imported) {
            String id = f.getName().replaceFirst("(?i)\\.(ttf|otf)$", "");
            if (id.matches("custom-[a-f0-9]{64}") && allowed(f))
                found.put(id, new Entry(id, labels().getString(id, "Imported font"), f));
        }
        List<Entry> sorted = new ArrayList<>(found.values());
        sorted.sort(Comparator.comparing((Entry e) -> e.label, String.CASE_INSENSITIVE_ORDER).thenComparing(e -> e.id));
        return sorted;
    }
    private static JSObject info(Entry entry) {
        JSObject obj = new JSObject();
        obj.put("id", entry.id);
        obj.put("label", entry.label);
        obj.put("source", entry.id.startsWith("custom-") ? "imported" : "system");
        return obj;
    }
    private static byte[] readBounded(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (out.size() + n > MAX_BYTES) throw new IOException("Font exceeds 8 MB");
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    @PluginMethod public void listFonts(PluginCall call) {
        worker.execute(() -> {
            try {
                JSArray fonts = new JSArray();
                for (Entry e : entries()) fonts.put(info(e));
                JSObject result = new JSObject();
                result.put("fonts", fonts);
                call.resolve(result);
            } catch (Exception e) { call.reject("Unable to list fonts"); }
        });
    }

    @PluginMethod public void loadFont(PluginCall call) {
        final String id = call.getString("id", "");
        if (!id.matches("(sys|custom)-[a-f0-9]{64}")) { call.reject("Invalid font ID"); return; }
        worker.execute(() -> {
            try {
                for (Entry entry : entries()) if (entry.id.equals(id)) {
                    try (InputStream in = new FileInputStream(entry.file)) {
                        JSObject result = new JSObject();
                        result.put("base64", Base64.encodeToString(readBounded(in), Base64.NO_WRAP));
                        call.resolve(result);
                        return;
                    }
                }
                call.reject("Font unavailable");
            } catch (Exception e) { call.reject("Unable to load font"); }
        });
    }

    @PluginMethod public void importFont(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // Some file providers give TTF/OTF a generic MIME type; validate content below.
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "onFontPicked");
    }

    @ActivityCallback private void onFontPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            JSObject cancelled = new JSObject(); cancelled.put("cancelled", true); call.resolve(cancelled); return;
        }
        if (!"content".equals(uri.getScheme())) { call.reject("Invalid document"); return; }
        worker.execute(() -> {
            File tmp = null;
            try {
                String label = "Imported font";
                try (Cursor cursor = getContext().getContentResolver().query(uri,
                        new String[]{ OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) label = cleanLabel(cursor.getString(0));
                } catch (Exception ignored) {}
                byte[] data;
                try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                    if (in == null) throw new IOException("Cannot open document");
                    data = readBounded(in);
                }
                if (data.length < 12) throw new IOException("Invalid font");
                boolean otf = data[0]=='O' && data[1]=='T' && data[2]=='T' && data[3]=='O';
                boolean ttf = (data[0]==0 && data[1]==1 && data[2]==0 && data[3]==0) ||
                        (data[0]=='t' && data[1]=='r' && data[2]=='u' && data[3]=='e');
                if (!otf && !ttf) throw new IOException("Only TTF and OTF fonts are supported");
                String id = "custom-" + sha256(data);
                File dir = importedDir();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create font directory");
                File target = new File(dir, id + (otf ? ".otf" : ".ttf"));
                if (!target.isFile()) {
                    File[] files = dir.listFiles(f -> f.getName().matches("custom-[a-f0-9]{64}\\.(ttf|otf)"));
                    if (files != null && files.length >= MAX_IMPORTED) throw new IOException("Maximum 12 imported fonts");
                    tmp = File.createTempFile("font-", otf ? ".otf" : ".ttf", dir);
                    try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(data); out.getFD().sync(); }
                    if (Build.VERSION.SDK_INT >= 29) new Font.Builder(tmp).build();
                    else Typeface.createFromFile(tmp);
                    if (!tmp.renameTo(target)) throw new IOException("Cannot save font");
                    tmp = null;
                }
                labels().edit().putString(id, label).apply();
                JSObject response = new JSObject(); response.put("font", info(new Entry(id, label, target)));
                call.resolve(response);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "Cannot import font" : e.getMessage());
            } finally { if (tmp != null) tmp.delete(); }
        });
    }

    @Override protected void handleOnDestroy() { worker.shutdownNow(); }
}
