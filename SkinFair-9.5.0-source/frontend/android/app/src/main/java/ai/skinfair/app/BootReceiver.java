package ai.skinfair.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/** After the phone restarts (or the app is updated): instant alerts come back on for a signed-in phone. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        SharedPreferences p = ctx.getSharedPreferences(BackgroundCheckWorker.PREFS, Context.MODE_PRIVATE);
        if (!p.getString("token", "").isEmpty() && p.getBoolean("live", true)) LiveAlertService.start(ctx);
    }
}
