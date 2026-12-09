package ai.skinfair.app;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * "Share to SkinFair": a photo shared from the gallery, WhatsApp or the camera app is handed to the web app,
 * which opens New analysis with it. The photo bytes are kept only in memory until the web app takes them.
 */
@CapacitorPlugin(name = "SharedImage")
public class SharedImagePlugin extends Plugin {
    private static byte[] pending;
    private static String pendingType = "image/jpeg";
    private static SharedImagePlugin instance;

    @Override
    public void load() { instance = this; }

    static void offer(byte[] data, String type) {
        pending = data;
        pendingType = type != null ? type : "image/jpeg";
        if (instance != null) instance.notifyListeners("shared", new JSObject(), true);
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSObject ret = new JSObject();
        if (pending != null) {
            ret.put("data", Base64.encodeToString(pending, Base64.NO_WRAP));
            ret.put("type", pendingType);
            pending = null;
        }
        call.resolve(ret);
    }
}
