package ai.skinfair.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.view.Display;
import android.view.WindowManager;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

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
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(LocationSettingsPlugin.class);
        registerPlugin(WidgetPlugin.class);
        super.onCreate(savedInstanceState);
        tuneWebView();
        watchInsets();
        highestRefreshRate();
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

    static volatile int[] insetsDp = {0, 0, 0, 0};   // top, right, bottom, left (CSS px)

    /** 10.0: the exact height of the status bar / camera cut-out and the gesture bar, given to the page as
     *  --safe-area-inset-* (older WebViews report env(safe-area-inset-*) as 0 in edge-to-edge apps, so screens
     *  slid under the status bar on some phones). */
    private void watchInsets() {
        try {
            WebView w = getBridge().getWebView();
            ViewCompat.setOnApplyWindowInsetsListener(w, (v, wi) -> {
                Insets i = wi.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                float d = getResources().getDisplayMetrics().density;
                insetsDp = new int[]{Math.round(i.top / d), Math.round(i.right / d), Math.round(i.bottom / d), Math.round(i.left / d)};
                pushInsets();
                return ViewCompat.onApplyWindowInsets(v, wi);
            });
            ViewCompat.requestApplyInsets(w);
        } catch (Exception ignored) {
            // the CSS env() fallback stays
        }
    }

    void pushInsets() {
        try {
            int[] i = insetsDp;
            String js = "(function(){var s=document.documentElement.style;window.__sfInsets=[" + i[0] + "," + i[1] + "," + i[2] + "," + i[3] + "];"
                + "s.setProperty('--safe-area-inset-top','" + i[0] + "px');s.setProperty('--safe-area-inset-right','" + i[1] + "px');"
                + "s.setProperty('--safe-area-inset-bottom','" + i[2] + "px');s.setProperty('--safe-area-inset-left','" + i[3] + "px');})()";
            getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
        } catch (Exception ignored) {
            // page not ready yet: Display.insets() is asked again by the page at start-up
        }
    }

    /** 10.0: run at the screen's highest refresh rate (90 / 120 Hz phones) instead of the 60 Hz default. */
    private void highestRefreshRate() {
        try {
            Display disp = getWindowManager().getDefaultDisplay();
            Display.Mode best = disp.getMode();
            for (Display.Mode m : disp.getSupportedModes()) {
                if (m.getPhysicalWidth() == best.getPhysicalWidth() && m.getPhysicalHeight() == best.getPhysicalHeight()
                        && m.getRefreshRate() > best.getRefreshRate()) best = m;
            }
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.preferredDisplayModeId = best.getModeId();
            getWindow().setAttributes(lp);
        } catch (Exception ignored) {
            // the phone decides
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        inForeground = true;
        pushInsets();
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
