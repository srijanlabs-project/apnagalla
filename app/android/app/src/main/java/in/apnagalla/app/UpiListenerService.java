package in.apnagalla.app;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * R13 UPI auto-match: when the shop allows it (Android's Notification access), keeps the text of
 * "money received" notifications from UPI, soundbox and bank apps, so ApnaGalla can match them to
 * open bills and khata. Nothing leaves the phone; only the last 50 are kept.
 */
public class UpiListenerService extends NotificationListenerService {

    static final String PREFS = "upi_inbox";
    static final String KEY = "items";
    private static final int KEEP = 50;
    private static final Pattern MONEY = Pattern.compile("(₹|rs\\.?|inr)\\s*[0-9]", Pattern.CASE_INSENSITIVE);
    private static final Pattern RECEIVED = Pattern.compile("received|credited|paid you|has sent|sent you|payment of|collected|प्राप्त|जमा", Pattern.CASE_INSENSITIVE);
    private static final Pattern OUTGOING = Pattern.compile("debited|you paid|sent to|paid to|deducted|otp", Pattern.CASE_INSENSITIVE);

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            if (sbn.getPackageName().equals(getPackageName())) return;
            Notification n = sbn.getNotification();
            if (n == null) return;
            Bundle ex = n.extras;
            String title = ex.getCharSequence(Notification.EXTRA_TITLE) == null ? "" : ex.getCharSequence(Notification.EXTRA_TITLE).toString();
            CharSequence big = ex.getCharSequence(Notification.EXTRA_BIG_TEXT);
            CharSequence txt = big != null ? big : ex.getCharSequence(Notification.EXTRA_TEXT);
            String text = (title + " " + (txt == null ? "" : txt.toString())).trim();
            if (text.length() > 600) text = text.substring(0, 600);
            if (!MONEY.matcher(text).find() || !RECEIVED.matcher(text).find() || OUTGOING.matcher(text).find()) return;
            save(this, sbn.getKey() + "|" + sbn.getPostTime(), sbn.getPackageName(), text, sbn.getPostTime());
        } catch (Exception ignored) {
            // A notification we can't read is skipped.
        }
    }

    static synchronized void save(Context ctx, String id, String pkg, String text, long at) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONArray old = new JSONArray(p.getString(KEY, "[]"));
        JSONArray out = new JSONArray();
        for (int i = 0; i < old.length(); i++) {
            JSONObject o = old.getJSONObject(i);
            if (o.optString("id").equals(id) || o.optString("text").equals(text)) return; // already have it
        }
        JSONObject item = new JSONObject();
        item.put("id", id);
        item.put("app", pkg);
        item.put("text", text);
        item.put("at", at);
        out.put(item);
        for (int i = 0; i < old.length() && out.length() < KEEP; i++) out.put(old.getJSONObject(i));
        p.edit().putString(KEY, out.toString()).apply();
    }
}
