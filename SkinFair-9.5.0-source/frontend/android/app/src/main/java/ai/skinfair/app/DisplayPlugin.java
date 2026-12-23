package ai.skinfair.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Zoom chosen in Settings → Appearance: scales all text in the app (like the phone's own font-size setting). */
@CapacitorPlugin(name = "Display")
public class DisplayPlugin extends Plugin {
    /** 10.0: status bar / cut-out / gesture bar sizes in CSS px (the page sets --safe-area-inset-* from them). */
    @PluginMethod
    public void insets(PluginCall call) {
        int[] i = MainActivity.insetsDp;
        com.getcapacitor.JSObject o = new com.getcapacitor.JSObject();
        o.put("top", i[0]); o.put("right", i[1]); o.put("bottom", i[2]); o.put("left", i[3]);
        call.resolve(o);
    }

    @PluginMethod
    public void setTextZoom(PluginCall call) {
        int pct = Math.max(80, Math.min(150, call.getInt("percent", 100)));
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().getSettings().setTextZoom(pct);
            call.resolve();
        });
    }
}
