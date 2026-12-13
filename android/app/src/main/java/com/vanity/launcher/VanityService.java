package com.vanity.launcher;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * Keeps Vanity running while it's in the background, so messages and calls still reach the phone
 * and the car (Android otherwise pauses apps it can't see). It runs when "Keep Vanity running"
 * is on (Settings), and during a call, so your voice keeps going with the screen off.
 */
public class VanityService extends Service {
    static final String CHANNEL = "vanity_background";
    private static final int ID = 0x10000001;
    private static boolean keepAlive;
    private static boolean inCall;
    private static Context app;

    static synchronized void setKeepAlive(Context ctx, boolean on) {
        if (ctx != null) app = ctx.getApplicationContext();
        keepAlive = on;
        update();
    }

    static synchronized void setInCall(Context ctx, boolean on) {
        if (ctx != null) app = ctx.getApplicationContext();
        if (inCall == on) return;
        inCall = on;
        update();
    }

    private static void update() {
        if (app == null) return;
        Intent intent = new Intent(app, VanityService.class);
        try {
            if (keepAlive || inCall) ContextCompat.startForegroundService(app, intent);
            else app.stopService(intent);
        } catch (RuntimeException e) {
            // Android doesn't allow starting it right now (Vanity is in the background): it
            // starts the next time Vanity is opened.
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        boolean call;
        boolean alive;
        synchronized (VanityService.class) {
            call = inCall;
            alive = keepAlive;
        }
        if (!call && !alive) {
            stopSelf();
            return START_NOT_STICKY;
        }
        Notification n = notification(call);
        int base = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0;
        int callTypes = Build.VERSION.SDK_INT >= 30 ? (ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE | ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL) : 0;
        try {
            ServiceCompat.startForeground(this, ID, n, call ? base | callTypes : base);
        } catch (RuntimeException e) {
            // The microphone isn't allowed from here: keep running without it.
            try {
                ServiceCompat.startForeground(this, ID, n, base);
            } catch (RuntimeException e2) {
                stopSelf();
            }
        }
        return START_NOT_STICKY;
    }

    private Notification notification(boolean call) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel channel = new NotificationChannel(CHANNEL, "Running in the background", NotificationManager.IMPORTANCE_MIN);
            channel.setDescription("Shown while Vanity keeps running so messages and calls reach you and your car");
            channel.setShowBadge(false);
            nm.createNotificationChannel(channel);
        }
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pending = PendingIntent.getActivity(this, ID, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(call ? "Vanity call in progress" : "Vanity is running")
            .setContentText(call ? "Tap to open the call" : "Messages and calls reach you and your car")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setContentIntent(pending)
            .build();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
