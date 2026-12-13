package com.vanity.launcher;

import android.Manifest;
import android.app.AppOpsManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.provider.MediaStore;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONException;

import androidx.core.app.NotificationCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Iterator;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The Android side of Vanity. The web side of this contract is src/mobile/native.ts:
 * keep the two in step.
 */
@CapacitorPlugin(
    name = "VanityNative",
    permissions = {
        @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE }),
        // Android 13+ asks before an app may show notifications (friends, messages).
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class VanityNativePlugin extends Plugin {

    /** Icons are drawn at this size (pixels): sharp on a phone grid without being heavy. */
    private static final int ICON_SIZE = 256;
    /** Leaving a game for less than this (a notification, the app switcher) doesn't end the session. */
    private static final long SESSION_GAP_MS = 60_000;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    // ---- apps ----

    @PluginMethod
    public void listApps(PluginCall call) {
        worker.execute(() -> {
            try {
                Context ctx = getContext();
                PackageManager pm = ctx.getPackageManager();
                Intent main = new Intent(Intent.ACTION_MAIN);
                main.addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> found = pm.queryIntentActivities(main, 0);

                File iconDir = new File(ctx.getFilesDir(), "icons");
                //noinspection ResultOfMethodCallIgnored
                iconDir.mkdirs();

                JSArray apps = new JSArray();
                Set<String> seen = new HashSet<>();
                for (ResolveInfo info : found) {
                    if (info.activityInfo == null) continue;
                    String pkg = info.activityInfo.packageName;
                    if (pkg == null || pkg.equals(ctx.getPackageName()) || !seen.add(pkg)) continue;
                    try {
                        ApplicationInfo app = pm.getApplicationInfo(pkg, 0);
                        PackageInfo pkgInfo = pm.getPackageInfo(pkg, 0);
                        JSObject o = new JSObject();
                        o.put("packageName", pkg);
                        o.put("name", String.valueOf(pm.getApplicationLabel(app)));
                        o.put("isGame", isGame(app));
                        o.put("installedAt", pkgInfo.firstInstallTime);
                        String icon = saveIcon(pm, app, iconDir, pkgInfo.lastUpdateTime);
                        o.put("icon", icon == null ? JSObject.NULL : icon);
                        apps.put(o);
                    } catch (Exception e) {
                        // An app that vanished mid-scan, or one we can't read: skip it.
                    }
                }
                JSObject res = new JSObject();
                res.put("apps", apps);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Could not list the apps on this phone", e);
            }
        });
    }

    @SuppressWarnings("deprecation")
    private static boolean isGame(ApplicationInfo app) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && app.category == ApplicationInfo.CATEGORY_GAME) return true;
        return (app.flags & ApplicationInfo.FLAG_IS_GAME) != 0;
    }

    /** Saves the app's icon as a PNG (once per app version) and returns its file:// address. */
    private static String saveIcon(PackageManager pm, ApplicationInfo app, File dir, long updatedAt) {
        try {
            File file = new File(dir, app.packageName + ".png");
            if (!file.exists() || file.lastModified() < updatedAt) {
                Drawable d = pm.getApplicationIcon(app);
                Bitmap bmp = Bitmap.createBitmap(ICON_SIZE, ICON_SIZE, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bmp);
                d.setBounds(0, 0, ICON_SIZE, ICON_SIZE);
                d.draw(canvas);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
                }
                bmp.recycle();
            }
            return Uri.fromFile(file).toString();
        } catch (Exception e) {
            return null;
        }
    }

    @PluginMethod
    public void launch(PluginCall call) {
        String pkg = call.getString("packageName");
        if (pkg == null || pkg.isEmpty()) {
            call.reject("No app given");
            return;
        }
        try {
            Intent intent = getContext().getPackageManager().getLaunchIntentForPackage(pkg);
            if (intent == null) {
                call.reject("That game is no longer installed");
                return;
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not start the game", e);
        }
    }

    /**
     * Asks Android to close a game that is in the background (it is, while the user is in Vanity).
     * Android only allows this for background apps and may keep some running.
     */
    @PluginMethod
    public void closeApp(PluginCall call) {
        String pkg = call.getString("packageName");
        JSObject res = new JSObject();
        res.put("closed", false);
        if (pkg == null || pkg.isEmpty() || pkg.equals(getContext().getPackageName())) {
            call.resolve(res);
            return;
        }
        try {
            android.app.ActivityManager am = (android.app.ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
            am.killBackgroundProcesses(pkg);
            res.put("closed", true);
        } catch (Exception e) {
            // Not allowed on this phone: the game simply stays open.
        }
        call.resolve(res);
    }

    // ---- playtime (Android's "Usage access") ----

    private boolean hasUsageAccess() {
        try {
            Context ctx = getContext();
            AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            int mode;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                mode = ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName());
            } else {
                //noinspection deprecation
                mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.getPackageName());
            }
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void usageAccess(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", hasUsageAccess());
        call.resolve(res);
    }

    @PluginMethod
    public void openUsageSettings(PluginCall call) {
        Context ctx = getContext();
        try {
            // Straight to Vanity's own switch where the phone supports it.
            Intent direct = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, Uri.parse("package:" + ctx.getPackageName()));
            direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(direct);
            call.resolve();
        } catch (Exception first) {
            try {
                Intent list = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
                list.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(list);
                call.resolve();
            } catch (Exception e) {
                call.reject("Could not open the Usage access settings", e);
            }
        }
    }

    @PluginMethod
    public void usage(PluginCall call) {
        Double sinceArg = call.getDouble("since");
        JSArray pkgArg = call.getArray("packages");
        if (sinceArg == null || pkgArg == null) {
            call.reject("since and packages are required");
            return;
        }
        final long since = sinceArg.longValue();
        final Set<String> wanted = new HashSet<>();
        try {
            JSONArray arr = pkgArg;
            for (int i = 0; i < arr.length(); i++) wanted.add(arr.getString(i));
        } catch (JSONException e) {
            call.reject("packages must be a list of app names");
            return;
        }

        worker.execute(() -> {
            JSArray sessions = new JSArray();
            JSObject res = new JSObject();
            res.put("sessions", sessions);
            if (!hasUsageAccess() || wanted.isEmpty()) {
                call.resolve(res);
                return;
            }
            try {
                long now = System.currentTimeMillis();
                UsageStatsManager usm = (UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
                UsageEvents events = usm.queryEvents(since, now);
                Map<String, long[]> open = new HashMap<>(); // package -> { start, lastPause }
                UsageEvents.Event ev = new UsageEvents.Event();
                while (events.hasNextEvent()) {
                    events.getNextEvent(ev);
                    String pkg = ev.getPackageName();
                    if (pkg == null || !wanted.contains(pkg)) continue;
                    int type = ev.getEventType();
                    long t = ev.getTimeStamp();
                    // 1 = moved to the foreground, 2 = moved to the background (same numbers on every Android version).
                    if (type == 1) {
                        long[] s = open.get(pkg);
                        if (s == null) {
                            open.put(pkg, new long[] { t, 0 });
                        } else if (s[1] > 0 && t - s[1] > SESSION_GAP_MS) {
                            addSession(sessions, pkg, s[0], s[1]);
                            s[0] = t;
                            s[1] = 0;
                        } else {
                            s[1] = 0;
                        }
                    } else if (type == 2) {
                        long[] s = open.get(pkg);
                        if (s != null) s[1] = t;
                    }
                }
                for (Map.Entry<String, long[]> e : open.entrySet()) {
                    long[] s = e.getValue();
                    // Still on screen with no "left" event yet: it isn't finished, so it is counted next time.
                    if (s[1] > 0) addSession(sessions, e.getKey(), s[0], s[1]);
                }
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Could not read app usage", e);
            }
        });
    }

    private static void addSession(JSArray out, String pkg, long start, long end) {
        if (end <= start) return;
        JSObject o = new JSObject();
        o.put("packageName", pkg);
        o.put("start", start);
        o.put("end", end);
        out.put(o);
    }

    // ---- music ----

    private String audioAlias() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "audio" : "storage";
    }

    @PluginMethod
    public void listMusic(PluginCall call) {
        if (getPermissionState(audioAlias()) == PermissionState.GRANTED) {
            readMusic(call);
        } else {
            requestPermissionForAlias(audioAlias(), call, "musicPermission");
        }
    }

    @PermissionCallback
    private void musicPermission(PluginCall call) {
        if (getPermissionState(audioAlias()) == PermissionState.GRANTED) {
            readMusic(call);
        } else {
            JSObject res = new JSObject();
            res.put("granted", false);
            res.put("tracks", new JSArray());
            call.resolve(res);
        }
    }

    private void readMusic(PluginCall call) {
        worker.execute(() -> {
            JSArray tracks = new JSArray();
            Uri collection = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL)
                : MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
            String[] cols = {
                MediaStore.Audio.Media._ID,
                MediaStore.Audio.Media.TITLE,
                MediaStore.Audio.Media.ARTIST,
                MediaStore.Audio.Media.ALBUM,
                MediaStore.Audio.Media.ALBUM_ID
            };
            // Songs only: no ringtones, alarms or notification sounds.
            String where = MediaStore.Audio.Media.IS_MUSIC + " != 0";
            try (Cursor c = getContext().getContentResolver().query(collection, cols, where, null, MediaStore.Audio.Media.TITLE + " COLLATE NOCASE ASC")) {
                if (c != null) {
                    int id = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
                    int title = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
                    int artist = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST);
                    int album = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM);
                    int albumId = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID);
                    Uri artBase = Uri.parse("content://media/external/audio/albumart");
                    while (c.moveToNext()) {
                        JSObject o = new JSObject();
                        o.put("uri", ContentUris.withAppendedId(collection, c.getLong(id)).toString());
                        o.put("title", c.getString(title) == null ? "Unknown" : c.getString(title));
                        o.put("artist", known(c.getString(artist)));
                        o.put("album", known(c.getString(album)));
                        long aid = c.isNull(albumId) ? 0 : c.getLong(albumId);
                        o.put("art", aid > 0 ? ContentUris.withAppendedId(artBase, aid).toString() : JSObject.NULL);
                        tracks.put(o);
                    }
                }
                JSObject res = new JSObject();
                res.put("granted", true);
                res.put("tracks", tracks);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Could not read the music on this phone", e);
            }
        });
    }

    /** Android fills unknown artists and albums with "<unknown>". */
    private static Object known(String s) {
        return s == null || s.isEmpty() || s.equals(MediaStore.UNKNOWN_STRING) ? JSObject.NULL : s;
    }

    // ---- updates ----

    /** Updates only ever come from Vanity's own releases. */
    private static final String UPDATE_PREFIX = "https://github.com/NoVanity99/Vanity/releases/";
    private volatile boolean updating = false;

    @PluginMethod
    public void installUpdate(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith(UPDATE_PREFIX)) {
            call.reject("That is not a Vanity update");
            return;
        }
        if (updating) {
            call.reject("An update is already downloading");
            return;
        }
        updating = true;
        worker.execute(() -> {
            try {
                Context ctx = getContext();
                File dir = new File(ctx.getCacheDir(), "updates");
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
                File apk = new File(dir, "Vanity.apk");
                download(url, apk);

                // Only install what is really a newer Vanity.
                PackageManager pm = ctx.getPackageManager();
                PackageInfo next = pm.getPackageArchiveInfo(apk.getAbsolutePath(), 0);
                PackageInfo mine = pm.getPackageInfo(ctx.getPackageName(), 0);
                if (next == null || !ctx.getPackageName().equals(next.packageName)) {
                    throw new IllegalStateException("The downloaded file is not Vanity");
                }
                if (PackageInfoCompat.getLongVersionCode(next) <= PackageInfoCompat.getLongVersionCode(mine)) {
                    throw new IllegalStateException("The downloaded version is not newer");
                }

                Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(install);
                call.resolve();
            } catch (Exception e) {
                call.reject("Could not download the update", e);
            } finally {
                updating = false;
            }
        });
    }

    private void download(String address, File target) throws Exception {
        HttpURLConnection conn = null;
        File part = new File(target.getPath() + ".part");
        try {
            // GitHub answers with a redirect to its download servers; follow up to five by hand so
            // every hop is checked to be https.
            String next = address;
            for (int hop = 0; ; hop++) {
                if (!next.startsWith("https://")) throw new IllegalStateException("Update address is not https");
                conn = (HttpURLConnection) new URL(next).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(20_000);
                conn.setReadTimeout(30_000);
                conn.setRequestProperty("User-Agent", "Vanity-Android");
                int code = conn.getResponseCode();
                if (code >= 300 && code < 400 && hop < 5) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (location == null) throw new IllegalStateException("Redirect without an address");
                    next = new URL(new URL(next), location).toString();
                    continue;
                }
                if (code != 200) throw new IllegalStateException("Download failed (HTTP " + code + ")");
                break;
            }
            long total = conn.getContentLengthLong();
            long done = 0;
            int lastPercent = -1;
            byte[] buf = new byte[64 * 1024];
            try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    done += n;
                    if (total > 0) {
                        int percent = (int) (done * 100 / total);
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject progress = new JSObject();
                            progress.put("percent", percent);
                            notifyListeners("updateProgress", progress);
                        }
                    }
                }
            }
            if (total > 0 && done != total) throw new IllegalStateException("The download was cut off");
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            if (!part.renameTo(target)) throw new IllegalStateException("Could not save the update");
        } finally {
            if (conn != null) conn.disconnect();
            //noinspection ResultOfMethodCallIgnored
            part.delete();
        }
    }

    // ---- account: sign-in requests and the saved session ----

    private final ExecutorService network = Executors.newFixedThreadPool(2);

    /**
     * One https request made here instead of in the web view, so the caller decides the Cookie and
     * Origin headers (the web view would not allow that). Android stores nothing about it.
     */
    @PluginMethod
    public void http(PluginCall call) {
        final String url = call.getString("url");
        final String method = call.getString("method", "GET");
        final JSObject headers = call.getObject("headers", new JSObject());
        final String body = call.getString("body");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Only https addresses are allowed");
            return;
        }
        network.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setUseCaches(false);
                conn.setConnectTimeout(15_000);
                conn.setReadTimeout(15_000);
                conn.setRequestMethod(method);
                for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                    String name = it.next();
                    conn.setRequestProperty(name, headers.getString(name));
                }
                if (body != null) {
                    conn.setDoOutput(true);
                    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                    conn.setFixedLengthStreamingMode(bytes.length);
                    try (OutputStream out = conn.getOutputStream()) {
                        out.write(bytes);
                    }
                }
                int status = conn.getResponseCode();
                JSObject outHeaders = new JSObject();
                JSArray setCookie = new JSArray();
                for (Map.Entry<String, List<String>> e : conn.getHeaderFields().entrySet()) {
                    if (e.getKey() == null || e.getValue() == null) continue;
                    String name = e.getKey().toLowerCase(java.util.Locale.ROOT);
                    if (name.equals("set-cookie")) {
                        for (String v : e.getValue()) setCookie.put(v);
                    } else if (!e.getValue().isEmpty()) {
                        outHeaders.put(name, e.getValue().get(e.getValue().size() - 1));
                    }
                }
                InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                if (in != null) {
                    try (InputStream stream = in) {
                        byte[] chunk = new byte[8192];
                        int n;
                        while ((n = stream.read(chunk)) != -1 && buf.size() < 2_000_000) buf.write(chunk, 0, n);
                    }
                }
                JSObject res = new JSObject();
                res.put("status", status);
                res.put("headers", outHeaders);
                res.put("setCookie", setCookie);
                res.put("body", buf.toString("UTF-8"));
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Could not reach the server", e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private static final String VAULT_KEY = "vanity-vault";
    private static final String VAULT_PREFS = "vanity-vault";

    /** An AES key that lives in the Android Keystore: it can be used by Vanity but never read out. */
    private static SecretKey vaultKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(VAULT_KEY)) return (SecretKey) ks.getKey(VAULT_KEY, null);
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(VAULT_KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return gen.generateKey();
    }

    /** Saves a small secret, encrypted (AES-GCM) with the Keystore key. A null value forgets it. */
    @PluginMethod
    public void secureSet(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty()) {
            call.reject("No key given");
            return;
        }
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
            if (value == null) {
                prefs.edit().remove(key).apply();
            } else {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, vaultKey());
                byte[] iv = cipher.getIV();
                byte[] data = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
                prefs.edit().putString(key, Base64.encodeToString(iv, Base64.NO_WRAP) + "." + Base64.encodeToString(data, Base64.NO_WRAP)).apply();
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not save to the phone's secure storage", e);
        }
    }

    @PluginMethod
    public void secureGet(PluginCall call) {
        String key = call.getString("key");
        JSObject res = new JSObject();
        res.put("value", JSObject.NULL);
        try {
            String stored = key == null ? null : getContext().getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE).getString(key, null);
            if (stored != null && stored.contains(".")) {
                String[] parts = stored.split("\\.", 2);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, vaultKey(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
                res.put("value", new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            // Unreadable (for example after restoring the app onto another phone): treated as not saved.
        }
        call.resolve(res);
    }

    // ---- links ----

    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("Only web addresses can be opened");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("No app on this phone can open that link", e);
        }
    }

    // ---- notifications: friends coming online, starting a game, messages ------------------

    private static final String FRIENDS_CHANNEL = "friends";

    private boolean canNotify() {
        return Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED;
    }

    /** Asks for permission to show notifications (Android 13+). Resolves { granted }. */
    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (canNotify()) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
        } else {
            requestPermissionForAlias("notifications", call, "notificationsPermission");
        }
    }

    @PermissionCallback
    private void notificationsPermission(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", canNotify());
        call.resolve(r);
    }

    /** Shows a notification. Tapping it opens Vanity and reports `action` (which chat or page to open). */
    @PluginMethod
    public void notify(PluginCall call) {
        JSObject r = new JSObject();
        if (!canNotify()) {
            r.put("shown", false);
            call.resolve(r);
            return;
        }
        Context ctx = getContext();
        String title = call.getString("title", "Vanity");
        String body = call.getString("body", "");
        String action = call.getString("action", "");
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(FRIENDS_CHANNEL, "Friends and messages", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Friends coming online, starting games, and new messages");
            nm.createNotificationChannel(channel);
        }
        int id = (int) (System.nanoTime() & 0x7fffffff);
        Intent intent = new Intent(ctx, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra("vanityAction", action);
        PendingIntent pending = PendingIntent.getActivity(ctx, id, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, FRIENDS_CHANNEL)
            .setSmallIcon(ctx.getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(pending);
        nm.notify(id, b.build());
        r.put("shown", true);
        call.resolve(r);
    }

    @Override
    public void load() {
        super.load();
        VanityEvents.attach(this);
        // "Keep Vanity running" was on: start it again now that Vanity is open.
        if (prefs().getBoolean("keepAlive", false)) VanityService.setKeepAlive(getContext(), true);
        // Opened by tapping a notification while Vanity wasn't running.
        reportNotificationTap(getActivity().getIntent());
        reportCallAnswer(getActivity().getIntent());
    }

    @Override
    protected void handleOnDestroy() {
        VanityEvents.attach(null);
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        reportNotificationTap(intent);
        reportCallAnswer(intent);
    }

    /** For VanityEvents: an event the page may not be listening for yet is kept until it is. */
    void emit(String event, JSObject data) {
        notifyListeners(event, data, true);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("vanity-native", Context.MODE_PRIVATE);
    }

    // ---- Android Auto: messages ----

    /** A message as a conversation notification (Reply and Mark as read, read aloud in the car). */
    @PluginMethod
    public void messageNotify(PluginCall call) {
        JSObject r = new JSObject();
        String conversation = call.getString("conversation", "");
        if (!canNotify() || conversation.isEmpty()) {
            r.put("shown", false);
            call.resolve(r);
            return;
        }
        Long at = call.getLong("at");
        boolean shown = Conversations.post(getContext(), conversation, call.getString("title", "Vanity"), Boolean.TRUE.equals(call.getBoolean("group", false)),
            call.getString("sender", "Friend"), call.getString("senderKey", conversation), call.getString("text", ""), at == null ? System.currentTimeMillis() : at, call.getString("avatar"));
        r.put("shown", shown);
        call.resolve(r);
    }

    /** Your reply was sent (text) or couldn't be (no text): the notification stops waiting. */
    @PluginMethod
    public void messageReplied(PluginCall call) {
        Conversations.replied(getContext(), call.getString("conversation", ""), call.getString("text"));
        call.resolve();
    }

    /** The chat was read in Vanity: its notification goes. */
    @PluginMethod
    public void messageClear(PluginCall call) {
        Conversations.clear(getContext(), call.getString("conversation", ""));
        call.resolve();
    }

    // ---- Android Auto: calls ----

    @PluginMethod
    public void callRing(PluginCall call) {
        JSObject r = new JSObject();
        r.put("native", VanityCalls.ring(getContext(), call.getString("roomId", ""), call.getString("name", "Vanity call")));
        call.resolve(r);
    }

    @PluginMethod
    public void callActive(PluginCall call) {
        VanityCalls.active(getContext(), call.getString("roomId", ""), call.getString("name", "Vanity call"));
        call.resolve();
    }

    @PluginMethod
    public void callEnd(PluginCall call) {
        VanityCalls.end(getContext(), call.getString("roomId", ""), Boolean.TRUE.equals(call.getBoolean("missed", false)));
        call.resolve();
    }

    /** "Keep Vanity running": remembered, and started again each time Vanity opens. */
    @PluginMethod
    public void keepAlive(PluginCall call) {
        Boolean on = call.getBoolean("on");
        if (on != null) {
            prefs().edit().putBoolean("keepAlive", on).apply();
            VanityService.setKeepAlive(getContext(), on);
        }
        JSObject r = new JSObject();
        r.put("on", prefs().getBoolean("keepAlive", false));
        call.resolve(r);
    }

    /** Answer, tapped on the ringing notification: Vanity opens and joins. */
    private void reportCallAnswer(Intent intent) {
        if (intent == null) return;
        String roomId = intent.getStringExtra(VanityCalls.EXTRA_ANSWER);
        if (roomId == null || roomId.isEmpty()) return;
        intent.removeExtra(VanityCalls.EXTRA_ANSWER);
        VanityCalls.cancelRing(getContext(), roomId);
        VanityConnection c = Build.VERSION.SDK_INT >= 26 ? VanityCalls.get(roomId) : null;
        if (c != null) c.onAnswer();
        else VanityCalls.emit("answer", roomId, null);
    }

    private void reportNotificationTap(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra("vanityAction");
        if (action == null || action.isEmpty()) return;
        intent.removeExtra("vanityAction");
        JSObject o = new JSObject();
        o.put("action", action);
        // Kept until the page is listening, so a cold start doesn't lose it.
        notifyListeners("notificationClick", o, true);
    }
}
