package com.block.messenger;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.JSObject;

@CapacitorPlugin(
    name = "BlockBackground",
    permissions = {
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
    }
)
public class BlockBackgroundPlugin extends Plugin {
    @PluginMethod
    public void requestCameraPermission(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            call.resolve(new JSObject().put("granted", true));
            return;
        }
        requestPermissionForAlias("camera", call, "cameraPermissionCallback");
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            call.resolve(new JSObject().put("granted", true));
        } else {
            call.reject("Разрешение на использование камеры не предоставлено.");
        }
    }

    @PluginMethod
    public void startMonitoring(PluginCall call) {
        try {
            String url = call.getString("url", "");
            String anon = call.getString("anon", "");
            String userId = call.getString("userId", "");
            String access = call.getString("accessToken", "");
            String refresh = call.getString("refreshToken", "");
            if (url.isEmpty() || anon.isEmpty() || userId.isEmpty() || refresh.isEmpty()) {
                call.reject("Не хватает данных сессии BLOCK для фоновой службы.");
                return;
            }
            Intent intent = new Intent(getContext(), BlockBackgroundService.class);
            intent.putExtra("url", url);
            intent.putExtra("anon", anon);
            intent.putExtra("user_id", userId);
            intent.putExtra("access", access);
            intent.putExtra("refresh", refresh);
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(intent);
            else getContext().startService(intent);
            call.resolve(new JSObject().put("started", true));
        } catch (Exception e) {
            call.reject("Не удалось запустить фоновую службу BLOCK: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopMonitoring(PluginCall call) {
        getContext().stopService(new Intent(getContext(), BlockBackgroundService.class));
        getContext().getSharedPreferences("block_background", 0).edit().clear().apply();
        call.resolve(new JSObject().put("stopped", true));
    }
}
