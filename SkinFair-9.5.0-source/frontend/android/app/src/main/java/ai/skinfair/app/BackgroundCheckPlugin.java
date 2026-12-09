package ai.skinfair.app;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.TimeUnit;

/** Turns the background check on (after signing in) and off (signing out), and hands over a tapped notification's page. */
@CapacitorPlugin(name = "BackgroundCheck")
public class BackgroundCheckPlugin extends Plugin {
    private static final String WORK = "skinfair-background-check";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(BackgroundCheckWorker.PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void configure(PluginCall call) {
        String server = call.getString("server", "");
        String token = call.getString("token", "");
        if (server.isEmpty() || token.isEmpty()) { call.reject("server and token are needed"); return; }
        SharedPreferences.Editor e = prefs().edit().putString("server", server).putString("token", token);
        String since = call.getString("since", "");
        if (!since.isEmpty()) e.putString("since", since);
        e.apply();
        BackgroundCheckWorker.channel(getContext());
        Constraints net = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(BackgroundCheckWorker.class, 15, TimeUnit.MINUTES)
            .setConstraints(net).build();
        WorkManager.getInstance(getContext()).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.UPDATE, req);
        // instant alerts: one open connection while the app is closed (the check above stays as the safety net)
        boolean live = call.getBoolean("live", true);
        prefs().edit().putBoolean("live", live).apply();
        if (live) LiveAlertService.start(getContext()); else LiveAlertService.stop(getContext());
        call.resolve();
    }

    /** The newest alert the app itself has shown: the background check only shows newer ones. */
    @PluginMethod
    public void seen(PluginCall call) {
        String at = call.getString("at", "");
        if (!at.isEmpty()) prefs().edit().putString("since", at).apply();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        prefs().edit().clear().apply();
        LiveAlertService.stop(getContext());
        WorkManager.getInstance(getContext()).cancelUniqueWork(WORK);
        call.resolve();
    }

    /** The page of the notification that opened the app (once), or "". */
    @PluginMethod
    public void takeLink(PluginCall call) {
        JSObject r = new JSObject();
        r.put("link", MainActivity.takeLink());
        call.resolve(r);
    }
}
