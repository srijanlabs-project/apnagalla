package in.apnagalla.app;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** R16: the web side turns the background notice check on (after sign-in) and off (on sign-out). */
@CapacitorPlugin(name = "Notices")
public class NoticesPlugin extends Plugin {

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(NoticeJob.PREFS, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("on", prefs().getString("key", null) != null);
        call.resolve(r);
    }

    /** key: this phone's device key; base: the server address. */
    @PluginMethod
    public void start(PluginCall call) {
        String key = call.getString("key");
        String base = call.getString("base");
        if (key == null || base == null) {
            call.reject("key and base are needed");
            return;
        }
        prefs().edit().putString("key", key).putString("base", base).apply();
        NoticeJob.schedule(getContext());
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        prefs().edit().clear().apply();
        NoticeJob.cancel(getContext());
        call.resolve();
    }

    /** For a test from the app: run one check now. */
    @PluginMethod
    public void checkNow(PluginCall call) {
        new Thread(() -> {
            try {
                NoticeJob.check(getContext());
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        }).start();
    }
}
