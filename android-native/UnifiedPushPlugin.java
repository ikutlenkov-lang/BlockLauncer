package com.block.messenger;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import kotlin.Unit;
import org.unifiedpush.android.connector.UnifiedPush;

@CapacitorPlugin(name = "UnifiedPush")
public class UnifiedPushPlugin extends Plugin {
    private static final String INSTANCE = "block-messenger";
    private static final String VAPID_PUBLIC_KEY = "BFibE0K2sswG_jmXuijMjNmu91taRMKybs3d_CyqmmUZtr907uvfr786dnTqed3gygtkxyz22m1XQeSE5tOz0QE";

    @PluginMethod
    public void register(PluginCall call) {
        try {
            UnifiedPush.tryUseCurrentOrDefaultDistributor(getActivity(), success -> {
                if (Boolean.TRUE.equals(success)) {
                    try {
                        UnifiedPush.register(getContext(), INSTANCE, "BLOCK Messenger", VAPID_PUBLIC_KEY);
                        call.resolve(new JSObject().put("started", true));
                    } catch (Exception error) {
                        call.reject("Не удалось зарегистрировать BLOCK в UnifiedPush: " + error.getMessage());
                    }
                } else {
                    call.reject("Совместимый push-дистрибьютор не найден. Установи и настрой приложение-дистрибьютор UnifiedPush, затем повтори.");
                }
                return Unit.INSTANCE;
            });
        } catch (Exception error) {
            call.reject("UnifiedPush: " + error.getMessage());
        }
    }

    @PluginMethod
    public void getRegistration(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences("block_unifiedpush", Context.MODE_PRIVATE);
        JSObject result = new JSObject();
        String endpoint = prefs.getString("endpoint", null);
        String p256dh = prefs.getString("p256dh", null);
        String auth = prefs.getString("auth", null);
        if (endpoint != null && p256dh != null && auth != null) {
            result.put("endpoint", endpoint);
            result.put("p256dh", p256dh);
            result.put("auth", auth);
        }
        call.resolve(result);
    }
}
