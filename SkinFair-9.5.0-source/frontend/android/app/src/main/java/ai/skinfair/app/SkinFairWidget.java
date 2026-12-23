package ai.skinfair.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * 10.3 home screen widget: today's UV, the next check-up and a "Check a spot" button. It shows only what the app
 * saved (no diagnosis, no names). The data comes from the app (Preferences key "sf_widget"); UV is shown only if
 * it is from today. Tapping opens SkinFair (the app lock still applies) on New analysis or Home.
 */
public class SkinFairWidget extends AppWidgetProvider {

    static void refreshAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        int[] ids = m.getAppWidgetIds(new ComponentName(ctx, SkinFairWidget.class));
        for (int id : ids) draw(ctx, m, id);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        for (int id : ids) draw(ctx, m, id);
    }

    private static PendingIntent open(Context ctx, String link, int req) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setAction(Intent.ACTION_MAIN);
        i.putExtra(MainActivity.EXTRA_LINK, link);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void draw(Context ctx, AppWidgetManager m, int id) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_skinfair);
        String uv = "UV –", uvSub = "Open SkinFair for today's UV", next = "No check-up booked";
        try {
            SharedPreferences sp = ctx.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE);
            JSONObject o = new JSONObject(sp.getString("sf_widget", "{}"));
            String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            if (today.equals(o.optString("uvDay")) && o.has("uv")) {
                uv = "UV " + Math.round(o.optDouble("uv"));
                uvSub = o.optString("uvLevel", "") + (o.optDouble("uv") >= 3 ? " · wear sunscreen" : "");
            }
            long at = o.optLong("nextAt", 0);
            if (at > System.currentTimeMillis() - 2 * 3600 * 1000L) {
                next = o.optString("nextKind", "Check-up") + " · " + new SimpleDateFormat("EEE d MMM, h:mm a", Locale.getDefault()).format(new Date(at));
            }
        } catch (Exception ignored) { /* nothing saved yet */ }
        v.setTextViewText(R.id.w_uv, uv);
        v.setTextViewText(R.id.w_uv_sub, uvSub);
        v.setTextViewText(R.id.w_next, next);
        v.setOnClickPendingIntent(R.id.w_check, open(ctx, "/predict", 1));
        v.setOnClickPendingIntent(R.id.w_root, open(ctx, "/", 2));
        m.updateAppWidget(id, v);
    }
}
