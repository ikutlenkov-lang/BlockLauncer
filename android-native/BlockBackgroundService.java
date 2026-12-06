package com.block.messenger;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

public class BlockBackgroundService extends Service {
    private static final String TAG = "BLOCK-Background";
    private static final String PREFS = "block_background";
    private static final String CHANNEL = "block_background_service";
    private static final int NOTIFICATION_ID = 7812;
    private ScheduledExecutorService executor;
    private volatile boolean running = false;

    @Override public void onCreate() {
        super.onCreate();
        createChannel();
        startForeground(NOTIFICATION_ID, buildOngoingNotification());
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (intent != null && intent.hasExtra("user_id")) {
            p.edit()
                .putString("url", intent.getStringExtra("url"))
                .putString("anon", intent.getStringExtra("anon"))
                .putString("user_id", intent.getStringExtra("user_id"))
                .putString("access", intent.getStringExtra("access"))
                .putString("refresh", intent.getStringExtra("refresh"))
                .apply();
        }
        if (!running) startPolling();
        return START_STICKY;
    }

    private void startPolling() {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (p.getString("user_id", null) == null || p.getString("refresh", null) == null) {
            stopSelf();
            return;
        }
        running = true;
        executor = Executors.newSingleThreadScheduledExecutor();
        executor.scheduleWithFixedDelay(this::pollSafely, 2, 10, TimeUnit.SECONDS);
    }

    private void pollSafely() {
        try { pollMessages(); }
        catch (Exception e) { Log.w(TAG, "Background message check failed", e); }
    }

    private void pollMessages() throws Exception {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        String base = p.getString("url", "");
        String anon = p.getString("anon", "");
        String user = p.getString("user_id", "");
        String access = p.getString("access", "");
        String refresh = p.getString("refresh", "");
        if (base.isEmpty() || anon.isEmpty() || user.isEmpty()) return;

        if (access.isEmpty()) access = refreshSession(base, anon, refresh);
        String cursor = p.getString("cursor", "");
        if (cursor.isEmpty()) {
            // Start at activation time: don't flood the user with old chat history.
            cursor = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US)
                .format(new java.util.Date(System.currentTimeMillis() - 5000));
            p.edit().putString("cursor", cursor).apply();
        }

        Uri uri = Uri.parse(base + "/rest/v1/messages").buildUpon()
            .appendQueryParameter("select", "id,sender_id,receiver_id,content,attachment_name,created_at")
            .appendQueryParameter("receiver_id", "eq." + user)
            .appendQueryParameter("created_at", "gte." + cursor)
            .appendQueryParameter("order", "created_at.asc")
            .appendQueryParameter("limit", "100")
            .build();
        HttpURLConnection c = (HttpURLConnection) new URL(uri.toString()).openConnection();
        c.setRequestMethod("GET");
        c.setConnectTimeout(12000);
        c.setReadTimeout(12000);
        c.setRequestProperty("apikey", anon);
        c.setRequestProperty("Authorization", "Bearer " + access);
        c.setRequestProperty("Accept", "application/json");
        int code = c.getResponseCode();
        if (code == 401) {
            c.disconnect();
            access = refreshSession(base, anon, refresh);
            pollMessagesWithAccess(base, anon, user, access);
            return;
        }
        if (code < 200 || code >= 300) {
            String error = read(c.getErrorStream());
            Log.w(TAG, "Messages REST returned " + code + ": " + error);
            c.disconnect();
            return;
        }
        JSONArray rows = new JSONArray(read(c.getInputStream()));
        c.disconnect();

        Set<String> seen = new HashSet<>();
        JSONArray stored = new JSONArray(p.getString("seen_ids", "[]"));
        for (int i=0;i<stored.length();i++) seen.add(stored.optString(i));
        String newest = cursor;
        for (int i=0;i<rows.length();i++) {
            JSONObject row = rows.getJSONObject(i);
            String id = row.optString("id", "");
            String created = row.optString("created_at", "");
            if (!id.isEmpty() && !seen.contains(id)) {
                String body = row.optString("content", "").trim();
                if (body.isEmpty()) {
                    String attachment = row.optString("attachment_name", "");
                    body = attachment.isEmpty() ? "У тебя новое сообщение" : "📎 " + attachment;
                }
                showMessage("Новое сообщение · BLOCK", body);
                seen.add(id);
            }
            if (created.compareTo(newest) > 0) newest = created;
        }
        JSONArray nextSeen = new JSONArray();
        int count = 0;
        for (String id : seen) {
            if (count++ >= 250) break;
            nextSeen.put(id);
        }
        if (newest.compareTo(cursor) > 0) cursor = newest;
        p.edit().putString("cursor", cursor).putString("seen_ids", nextSeen.toString())
            .putString("access", access).apply();
    }

    private void pollMessagesWithAccess(String base, String anon, String user, String access) throws Exception {
        SharedPreferences p = getSharedPreferences(PREFS, MODE_PRIVATE);
        p.edit().putString("access", access).apply();
        // The next scheduled poll uses the refreshed token.
    }

    private String refreshSession(String base, String anon, String refresh) throws Exception {
        if (refresh == null || refresh.isEmpty()) throw new Exception("No refresh token");
        HttpURLConnection c = (HttpURLConnection) new URL(base + "/auth/v1/token?grant_type=refresh_token").openConnection();
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setConnectTimeout(12000);
        c.setReadTimeout(12000);
        c.setRequestProperty("apikey", anon);
        c.setRequestProperty("Content-Type", "application/json");
        JSONObject payload = new JSONObject().put("refresh_token", refresh);
        try (OutputStream out = c.getOutputStream()) { out.write(payload.toString().getBytes(StandardCharsets.UTF_8)); }
        int code = c.getResponseCode();
        String response = read(code >= 200 && code < 300 ? c.getInputStream() : c.getErrorStream());
        c.disconnect();
        if (code < 200 || code >= 300) throw new Exception("Session refresh failed (" + code + ")");
        JSONObject json = new JSONObject(response);
        String access = json.optString("access_token", "");
        String nextRefresh = json.optString("refresh_token", refresh);
        if (access.isEmpty()) throw new Exception("Supabase returned no access token");
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
            .putString("access", access).putString("refresh", nextRefresh).apply();
        return access;
    }

    private String read(InputStream stream) throws Exception {
        if (stream == null) return "";
        StringBuilder b = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line; while ((line = r.readLine()) != null) b.append(line);
        }
        return b.toString();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(new NotificationChannel(
                CHANNEL, "BLOCK работает в фоне", NotificationManager.IMPORTANCE_LOW));
            manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(new NotificationChannel(
                "block_messages", "Сообщения BLOCK", NotificationManager.IMPORTANCE_HIGH));
        }
    }

    private Notification buildOngoingNotification() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pending = launch == null ? null : PendingIntent.getActivity(
            this, 7812, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle("BLOCK работает в фоне")
            .setContentText("Проверяем новые сообщения")
            .setOngoing(true).setOnlyAlertOnce(true);
        if (pending != null) b.setContentIntent(pending);
        return b.build();
    }

    private void showMessage(String title, String body) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pending = launch == null ? null : PendingIntent.getActivity(
            this, (int)(System.currentTimeMillis() & 0x7fffffff), launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, "block_messages") : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle(title).setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true).setPriority(Notification.PRIORITY_HIGH);
        if (pending != null) b.setContentIntent(pending);
        manager.notify((int)(System.currentTimeMillis() & 0x7fffffff), b.build());
    }

    @Override public void onDestroy() {
        running = false;
        if (executor != null) executor.shutdownNow();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
