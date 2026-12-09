package ai.skinfair.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;

/**
 * Runs about every 15 minutes while SkinFair is closed: asks the clinic's server for new notifications (new analyses,
 * messages, doctor replies, check-up reminders) with a key that can only read them, and shows them as phone
 * notifications. Tapping one opens the app on that page. Nothing is shown while the app is open (it shows them itself).
 */
public class BackgroundCheckWorker extends Worker {
    static final String PREFS = "skinfair_background";
    static final String CHANNEL = "skinfair_alerts";

    public BackgroundCheckWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String server = p.getString("server", "");
        String token = p.getString("token", "");
        if (server.isEmpty() || token.isEmpty()) return Result.success();
        String since = p.getString("since", "");
        HttpURLConnection c = null;
        try {
            String url = server.replaceAll("/+$", "") + "/api/notifications/poll"
                + (since.isEmpty() ? "" : "?since=" + URLEncoder.encode(since, "UTF-8"));
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestProperty("Authorization", "Bearer " + token);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("ngrok-skip-browser-warning", "1");
            c.setRequestProperty("User-Agent", "SkinFairApp (Linux; Android) background");
            int code = c.getResponseCode();
            if (code == 401) {   // signed out on this phone or the key ended: stop until the app signs in again
                p.edit().remove("token").apply();
                return Result.success();
            }
            if (code != 200) return Result.retry();
            InputStream in = c.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0 && out.size() < 512 * 1024) out.write(buf, 0, n);
            JSONObject body = new JSONObject(out.toString("UTF-8"));
            JSONArray items = body.optJSONArray("items");
            // the app open in front shows its own alerts; first run after signing in: only mark the time
            if (items != null && !MainActivity.inForeground && !since.isEmpty()) {
                for (int i = Math.min(items.length(), 5) - 1; i >= 0; i--) show(ctx, items.getJSONObject(i));
            }
            String now = body.optString("now", "");
            if (!now.isEmpty()) p.edit().putString("since", now).apply();
            return Result.success();
        } catch (Exception e) {
            return Result.retry();
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static void channel(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Alerts from your clinic", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("New analyses, messages, doctor replies and check-up reminders");
            ctx.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
    }

    static void show(Context ctx, JSONObject n) {
        channel(ctx);
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        open.putExtra(MainActivity.EXTRA_LINK, n.optString("link", "/"));
        int id = n.optString("id", String.valueOf(System.nanoTime())).hashCode();
        PendingIntent pi = PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_skinfair)
            .setColor(0xFF0F766E)
            .setContentTitle(n.optString("title", "SkinFair"))
            .setContentText(n.optString("text", ""))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(n.optString("text", "")))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pi);
        try {
            NotificationManagerCompat.from(ctx).notify(id, b.build());
        } catch (SecurityException ignored) {
            // notifications not allowed on this phone: nothing to show
        }
    }
}
