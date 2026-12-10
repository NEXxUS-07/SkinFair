package ai.skinfair.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

public class MainActivity extends BridgeActivity {
    private static final int MAX_BYTES = 25 * 1024 * 1024;
    static final String EXTRA_LINK = "skinfair_link";
    static volatile boolean inForeground = false;
    private static volatile String pendingLink = "";

    static String takeLink() {
        String l = pendingLink;
        pendingLink = "";
        return l;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SharedImagePlugin.class);
        registerPlugin(LocalNetworkPlugin.class);
        registerPlugin(DisplayPlugin.class);
        registerPlugin(BackgroundCheckPlugin.class);
        super.onCreate(savedInstanceState);
        tuneWebView();
        handleShare(getIntent());
        handleLink(getIntent());
    }

    /** Smooth scrolling and a renderer Android keeps alive while the app is open (no reload after a camera trip). */
    private void tuneWebView() {
        try {
            WebView w = getBridge().getWebView();
            WebSettings ws = w.getSettings();
            ws.setOffscreenPreRaster(true);
            ws.setAllowFileAccessFromFileURLs(false);
            ws.setAllowUniversalAccessFromFileURLs(false);
            w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        } catch (Exception ignored) {
            // an older WebView without these settings: the defaults are fine
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        inForeground = true;
    }

    @Override
    public void onPause() {
        inForeground = false;
        super.onPause();
    }

    /** Opened from a SkinFair notification: the web app goes to its page (BackgroundCheck.takeLink). */
    private void handleLink(Intent intent) {
        if (intent == null) return;
        String link = intent.getStringExtra(EXTRA_LINK);
        if (link != null && link.startsWith("/")) pendingLink = link;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleShare(intent);
        handleLink(intent);
    }

    /** A photo shared to SkinFair (Share -> SkinFair): read it and hand it to the web app. */
    private void handleShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        String type = intent.getType();
        if (type == null || !type.startsWith("image/")) return;
        Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri == null) return;
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) return;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > MAX_BYTES) return;   // not a photo we can analyse
            }
            SharedImagePlugin.offer(out.toByteArray(), type);
        } catch (Exception ignored) {
            // unreadable file: nothing to analyse
        }
    }
}
