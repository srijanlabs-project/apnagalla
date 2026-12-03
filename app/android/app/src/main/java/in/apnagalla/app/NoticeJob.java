package in.apnagalla.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * R16 notices without Firebase: Android's own JobScheduler runs this about every 15 minutes when
 * the phone has internet. It asks our server for anything new (online order, quote accepted, stock
 * on the way, plan ending) with this phone's read-only device key, and shows each new one as a
 * notification. No Google service is used, so it works on phones without Play Services.
 */
public class NoticeJob extends JobService {
    static final int JOB_ID = 4716;
    static final String PREFS = "notices";
    static final String CHANNEL = "store_news";

    static void schedule(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(ctx, NoticeJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true)
                .build();
        js.schedule(job);
    }

    static void cancel(Context ctx) {
        JobScheduler js = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js != null) js.cancel(JOB_ID);
    }

    @Override
    public boolean onStartJob(final JobParameters params) {
        new Thread(() -> {
            try {
                check(getApplicationContext());
            } catch (Exception ignored) {
                // Try again at the next run.
            }
            jobFinished(params, false);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    static void check(Context ctx) throws Exception {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String key = p.getString("key", null);
        String base = p.getString("base", null);
        if (key == null || base == null) return;
        String since = p.getString("since", "");
        String url = base + "/v1/notices" + (since.isEmpty() ? "" : "?since=" + URLEncoder.encode(since, "UTF-8"));
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(15000);
        c.setRequestProperty("x-device-key", key);
        int code = c.getResponseCode();
        if (code == 401) {
            // Signed out or removed: stop asking.
            p.edit().clear().apply();
            cancel(ctx);
            return;
        }
        if (code != 200) return;
        StringBuilder sb = new StringBuilder();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
        }
        JSONObject res = new JSONObject(sb.toString());
        JSONArray list = res.optJSONArray("notices");
        // Ids already shown (the plan notice is worked out on each check, so its id repeats).
        List<String> seen = new ArrayList<>(Arrays.asList(p.getString("seen", "").split("\n")));
        channel(ctx);
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject n = list.getJSONObject(i);
            String id = n.optString("id");
            if (id.isEmpty() || seen.contains(id)) continue;
            show(ctx, id, n.optString("title"), n.optString("body"));
            seen.add(id);
        }
        while (seen.size() > 100) seen.remove(0);
        p.edit().putString("since", res.optString("now", since)).putString("seen", String.join("\n", seen)).apply();
    }

    private static void channel(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm != null && nm.getNotificationChannel(CHANNEL) == null) {
                nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Orders and store news", NotificationManager.IMPORTANCE_DEFAULT));
            }
        }
    }

    private static void show(Context ctx, String id, String title, String body) {
        Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        PendingIntent pi = open == null ? null : PendingIntent.getActivity(ctx, id.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
                .setSmallIcon(ctx.getApplicationInfo().icon)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true);
        if (pi != null) b.setContentIntent(pi);
        try {
            NotificationManagerCompat.from(ctx).notify(id.hashCode(), b.build());
        } catch (SecurityException ignored) {
            // Notifications not allowed on this phone.
        }
    }
}
