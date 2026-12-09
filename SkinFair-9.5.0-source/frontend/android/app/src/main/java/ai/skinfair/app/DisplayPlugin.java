package ai.skinfair.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Zoom chosen in Settings → Appearance: scales all text in the app (like the phone's own font-size setting). */
@CapacitorPlugin(name = "Display")
public class DisplayPlugin extends Plugin {
    @PluginMethod
    public void setTextZoom(PluginCall call) {
        int pct = Math.max(80, Math.min(150, call.getInt("percent", 100)));
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().getSettings().setTextZoom(pct);
            call.resolve();
        });
    }
}
