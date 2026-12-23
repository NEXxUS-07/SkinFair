package ai.skinfair.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** 10.3: the app saved new widget data (Preferences "sf_widget"): redraw the home screen widgets. */
@CapacitorPlugin(name = "HomeWidget")
public class WidgetPlugin extends Plugin {
    @PluginMethod
    public void refresh(PluginCall call) {
        try { SkinFairWidget.refreshAll(getContext()); } catch (Exception ignored) { /* no widget placed */ }
        call.resolve();
    }
}
