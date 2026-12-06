package com.block.messenger;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import org.json.JSONObject;
import org.unifiedpush.android.connector.PushService;
import org.unifiedpush.android.connector.FailedReason;
import org.unifiedpush.android.connector.data.PushEndpoint;
import org.unifiedpush.android.connector.data.PushMessage;
import org.unifiedpush.android.connector.data.PublicKeySet;

public class BlockPushService extends PushService {
    private static final String TAG = "BLOCK-UnifiedPush";
    private static final String PREFS = "block_unifiedpush";
    private static final String CHANNEL = "block_messages";

    @Override
    public void onNewEndpoint(PushEndpoint endpoint, String instance) {
        PublicKeySet keys = endpoint.getPubKeySet();
        if (keys == null) {
            Log.e(TAG, "UnifiedPush endpoint did not include Web Push keys");
            return;
        }
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
            .putString("endpoint", endpoint.getUrl())
            .putString("p256dh", keys.getPubKey())
            .putString("auth", keys.getAuth())
            .apply();
        Log.i(TAG, "BLOCK UnifiedPush endpoint saved");
    }

    @Override
    public void onMessage(PushMessage message, String instance) {
        try {
            String raw = new String(message.getContent(), java.nio.charset.StandardCharsets.UTF_8);
            JSONObject payload = new JSONObject(raw);
            String title = payload.optString("title", "BLOCK");
            String body = payload.optString("body", "У тебя новое сообщение");
            showNotification(title, body);
        } catch (Exception error) {
            Log.e(TAG, "Could not parse BLOCK push payload", error);
            showNotification("BLOCK", "У тебя новое сообщение");
        }
    }

    @Override
    public void onRegistrationFailed(FailedReason reason, String instance) {
        Log.e(TAG, "UnifiedPush registration failed: " + reason);
    }

    @Override
    public void onUnregistered(String instance) {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        prefs.edit().remove("endpoint").remove("p256dh").remove("auth").apply();
        Log.w(TAG, "BLOCK UnifiedPush registration removed");
    }

    private void showNotification(String title, String body) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL, "Сообщения BLOCK", NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Новые сообщения BLOCK");
            manager.createNotificationChannel(channel);
        }

        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent contentIntent = null;
        if (launch != null) {
            launch.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            contentIntent = PendingIntent.getActivity(
                this, 7001, launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
        }

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL)
            : new Notification.Builder(this);
        builder.setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(Notification.PRIORITY_HIGH);
        if (contentIntent != null) builder.setContentIntent(contentIntent);
        manager.notify((int) (System.currentTimeMillis() & 0x7fffffff), builder.build());
    }
}
