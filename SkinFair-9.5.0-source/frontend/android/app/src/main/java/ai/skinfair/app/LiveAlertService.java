package ai.skinfair.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/**
 * Instant alerts with the app closed: keeps one connection to the clinic's server open (Server-Sent Events from
 * /api/notifications/stream) and shows each new notification the moment the server saves it, on Wi-Fi or mobile data,
 * on the same network or over the internet link. One long connection is also a single request on metered links.
 * Android requires a small permanent notification while it runs ("Instant alerts are on"); the 15-minute background
 * check stays as the safety net (e.g. while the phone is in deep sleep).
 */
public class LiveAlertService extends Service {
    static final String CHANNEL = "skinfair_live";
    private static final int ONGOING_ID = 7301;
    private volatile boolean running = false;
    private volatile HttpURLConnection conn = null;
    private Thread worker = null;

    static void start(Context ctx) {
        Intent i = new Intent(ctx, LiveAlertService.class);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception ignored) {
            // not allowed right now (e.g. started from the background): the background check still runs
        }
    }

    static void stop(Context ctx) {
        ctx.stopService(new Intent(ctx, LiveAlertService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification n = ongoing();
        try {
            int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING : 0;
            ServiceCompat.startForeground(this, ONGOING_ID, n, type);
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!running) {
            running = true;
            worker = new Thread(this::loop, "skinfair-live-alerts");
            worker.start();
        }
        return START_STICKY;   // Android restarts it if it had to stop it
    }

    @Override
    public void onDestroy() {
        running = false;
        HttpURLConnection c = conn;
        if (c != null) c.disconnect();
        if (worker != null) worker.interrupt();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification ongoing() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Instant alerts (connection)", NotificationManager.IMPORTANCE_MIN);
            ch.setDescription("Keeps SkinFair connected so messages and alerts arrive at once. You can hide this notification.");
            ch.setShowBadge(false);
            getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, ONGOING_ID, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_skinfair)
            .setColor(0xFFFF4F1A)
            .setContentTitle("Instant alerts are on")
            .setContentText("Messages and alerts from your clinic arrive at once")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setShowWhen(false)
            .setContentIntent(pi)
            .build();
    }

    private void loop() {
        int backoff = 2;
        while (running) {
            SharedPreferences p = getSharedPreferences(BackgroundCheckWorker.PREFS, Context.MODE_PRIVATE);
            String server = p.getString("server", "");
            String token = p.getString("token", "");
            if (server.isEmpty() || token.isEmpty()) {   // signed out on this phone
                running = false;
                stopSelf();
                return;
            }
            boolean gotData = false;
            try {
                String since = p.getString("since", "");
                String url = server.replaceAll("/+$", "") + "/api/notifications/stream"
                    + (since.isEmpty() ? "" : "?since=" + URLEncoder.encode(since, "UTF-8"));
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                conn = c;
                c.setConnectTimeout(15000);
                c.setReadTimeout(70000);   // the server pings every 25 s
                c.setRequestProperty("Authorization", "Bearer " + token);
                c.setRequestProperty("Accept", "text/event-stream");
                c.setRequestProperty("ngrok-skip-browser-warning", "1");
                c.setRequestProperty("User-Agent", "SkinFairApp (Linux; Android) live-alerts");
                int code = c.getResponseCode();
                if (code == 401) {
                    p.edit().remove("token").apply();
                    running = false;
                    stopSelf();
                    return;
                }
                if (code == 200) {
                    BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8));
                    String line;
                    while (running && (line = in.readLine()) != null) {
                        if (!line.startsWith("data:")) continue;
                        gotData = true;
                        backoff = 2;
                        handle(p, new JSONObject(line.substring(5).trim()), !since.isEmpty());
                        since = p.getString("since", "");
                    }
                }
                c.disconnect();
            } catch (Exception ignored) {
                // no network, server off or the link dropped: try again shortly
            } finally {
                conn = null;
            }
            if (!running) return;
            try {
                Thread.sleep((gotData ? 1 : backoff) * 1000L);
            } catch (InterruptedException e) {
                return;
            }
            if (!gotData) backoff = Math.min(backoff * 2, 60);
        }
    }

    private void handle(SharedPreferences p, JSONObject body, boolean hadSince) throws Exception {
        JSONArray items = body.optJSONArray("items");
        // the app open in front shows its own alerts; the very first connection after signing in only marks the time
        if (items != null && hadSince && !MainActivity.inForeground) {
            for (int i = Math.min(items.length(), 5) - 1; i >= 0; i--) BackgroundCheckWorker.show(this, items.getJSONObject(i));
        }
        String now = body.optString("now", "");
        if (!now.isEmpty()) p.edit().putString("since", now).apply();
    }
}
