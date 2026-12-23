package ai.skinfair.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;

/**
 * 10.2 in-app updater: downloads the new APK into ONE file in the app's own cache (an older or half file is replaced or
 * resumed, so updates never pile up in Downloads), checks its SHA-256 and that it is the same app signed with the same
 * key, then opens Android's installer. Android still asks the user to confirm the install.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private volatile boolean cancelled = false;
    private volatile Thread worker;

    private File dir() {
        File d = new File(getContext().getCacheDir(), "updates");
        d.mkdirs();
        return d;
    }

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(r);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 26) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        }
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        String sha = call.getString("sha256", "");
        String version = call.getString("version", "new").replaceAll("[^0-9A-Za-z._-]", "");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("No download address");
            return;
        }
        if (worker != null && worker.isAlive()) {
            call.reject("A download is already running");
            return;
        }
        cancelled = false;
        call.setKeepAlive(false);
        worker = new Thread(() -> run(call, url, sha, version));
        worker.start();
    }

    private void run(PluginCall call, String url, String sha, String version) {
        File out = new File(dir(), "SkinFair-" + version + ".apk");
        File part = new File(dir(), "SkinFair-" + version + ".apk.part");
        for (File f : dir().listFiles()) {           // one update file only: remove older versions
            if (!f.equals(out) && !f.equals(part)) f.delete();
        }
        try {
            if (out.isFile() && (sha.isEmpty() || sha.equalsIgnoreCase(sha256(out))) && sameApp(out)) {
                done(call, out, true);
                return;
            }
            out.delete();
            long have = part.isFile() ? part.length() : 0;
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("ngrok-skip-browser-warning", "1");
            if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
            int code = c.getResponseCode();
            if (code == 200) have = 0;                 // the server sent the whole file again
            else if (code != 206) throw new Exception("The server answered " + code);
            long total = have + Math.max(0, c.getContentLengthLong());
            try (InputStream in = c.getInputStream(); FileOutputStream fo = new FileOutputStream(part, have > 0)) {
                byte[] buf = new byte[64 * 1024];
                long got = have, last = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (cancelled) throw new InterruptedException("Stopped");
                    fo.write(buf, 0, n);
                    got += n;
                    long now = System.currentTimeMillis();
                    if (now - last > 150) {
                        last = now;
                        JSObject p = new JSObject();
                        p.put("loaded", got);
                        p.put("total", total);
                        notifyListeners("progress", p);
                    }
                }
            } finally {
                c.disconnect();
            }
            JSObject p = new JSObject();
            p.put("loaded", part.length());
            p.put("total", part.length());
            p.put("verifying", true);
            notifyListeners("progress", p);
            if (!sha.isEmpty() && !sha.equalsIgnoreCase(sha256(part))) {
                part.delete();
                throw new Exception("The file did not download correctly (checksum). Please try again.");
            }
            if (!sameApp(part)) {
                part.delete();
                throw new Exception("This file is not the SkinFair app signed by your clinic, so it was not installed.");
            }
            if (!part.renameTo(out)) throw new Exception("Could not save the update");
            done(call, out, false);
        } catch (InterruptedException e) {
            call.reject("Stopped", "CANCELLED");
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Download failed" : e.getMessage(), "FAILED");
        }
    }

    private void done(PluginCall call, File out, boolean cached) {
        JSObject r = new JSObject();
        r.put("path", out.getAbsolutePath());
        r.put("size", out.length());
        r.put("cached", cached);
        call.resolve(r);
    }

    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        File f = path == null ? null : new File(path);
        if (f == null || !f.isFile() || !f.getParentFile().equals(dir())) {
            call.reject("Download the update first");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            JSObject r = new JSObject();
            r.put("needsPermission", true);
            call.resolve(r);
            return;
        }
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        JSObject r = new JSObject();
        r.put("started", true);
        call.resolve(r);
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] b = new byte[64 * 1024];
            int n;
            while ((n = in.read(b)) > 0) md.update(b, 0, n);
        }
        StringBuilder s = new StringBuilder();
        for (byte x : md.digest()) s.append(String.format("%02x", x));
        return s.toString();
    }

    @SuppressWarnings("deprecation")
    private boolean sameApp(File apk) {
        PackageManager pm = getContext().getPackageManager();
        String me = getContext().getPackageName();
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo a = pm.getPackageArchiveInfo(apk.getAbsolutePath(), PackageManager.GET_SIGNING_CERTIFICATES);
                PackageInfo b = pm.getPackageInfo(me, PackageManager.GET_SIGNING_CERTIFICATES);
                if (a == null || !me.equals(a.packageName) || a.signingInfo == null || b.signingInfo == null) return false;
                Signature[] sa = a.signingInfo.getApkContentsSigners(), sb = b.signingInfo.getApkContentsSigners();
                return sa != null && sb != null && Arrays.equals(sa, sb);
            }
            PackageInfo a = pm.getPackageArchiveInfo(apk.getAbsolutePath(), PackageManager.GET_SIGNATURES);
            PackageInfo b = pm.getPackageInfo(me, PackageManager.GET_SIGNATURES);
            return a != null && me.equals(a.packageName) && Arrays.equals(a.signatures, b.signatures);
        } catch (Exception e) {
            return false;
        }
    }
}
