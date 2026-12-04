package in.apnagalla.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

/** R13: the web side's view of the UPI notifications kept by UpiListenerService. */
@CapacitorPlugin(name = "UpiInbox")
public class UpiInboxPlugin extends Plugin {

    private boolean enabled() {
        String flat = Settings.Secure.getString(getContext().getContentResolver(), "enabled_notification_listeners");
        ComponentName me = new ComponentName(getContext(), UpiListenerService.class);
        return flat != null && flat.contains(me.flattenToString());
    }

    /** False in the website APK, whose manifest leaves the listener out (Play Protect blocks it there). */
    private boolean available() {
        try {
            getContext().getPackageManager().getServiceInfo(new ComponentName(getContext(), UpiListenerService.class), 0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("available", available());
        r.put("enabled", available() && enabled());
        call.resolve(r);
    }

    /** Android's Notification access screen, where the shop turns ApnaGalla on. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        try {
            SharedPreferences p = getContext().getSharedPreferences(UpiListenerService.PREFS, Context.MODE_PRIVATE);
            JSONArray a = new JSONArray(p.getString(UpiListenerService.KEY, "[]"));
            JSObject r = new JSObject();
            r.put("items", JSArray.from(toList(a)));
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Forget these ids (matched or dismissed). */
    @PluginMethod
    public void remove(PluginCall call) {
        try {
            JSArray ids = call.getArray("ids");
            Set<String> drop = new HashSet<>(ids.toList());
            SharedPreferences p = getContext().getSharedPreferences(UpiListenerService.PREFS, Context.MODE_PRIVATE);
            JSONArray a = new JSONArray(p.getString(UpiListenerService.KEY, "[]"));
            JSONArray out = new JSONArray();
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                if (!drop.contains(o.optString("id"))) out.put(o);
            }
            p.edit().putString(UpiListenerService.KEY, out.toString()).apply();
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    private static java.util.List<Object> toList(JSONArray a) throws Exception {
        java.util.List<Object> l = new java.util.ArrayList<>();
        for (int i = 0; i < a.length(); i++) l.add(a.getJSONObject(i));
        return l;
    }
}
