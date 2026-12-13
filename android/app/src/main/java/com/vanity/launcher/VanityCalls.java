package com.vanity.launcher;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;

import com.getcapacitor.JSObject;

import java.util.HashMap;
import java.util.Map;

/**
 * Vanity calls as real calls on Android: each one is handed to Android's phone system (a
 * "self-managed" call), so it rings like a phone call, shows on the lock screen, and in Android
 * Auto appears on the car's own call screen with answer, decline and hang up. Vanity's voice
 * rooms still carry the sound; this only tells Android (and the car) about the call.
 * Android 8+; older phones get a plain ringing notification.
 */
final class VanityCalls {
    static final String CHANNEL = "vanity_calls";
    static final String EXTRA_ROOM = "vanityRoom";
    static final String EXTRA_NAME = "vanityName";
    static final String ACTION_DECLINE = "com.vanity.launcher.CALL_DECLINE";
    static final String EXTRA_ANSWER = "vanityCallAnswer";

    /** The calls Android knows about, by voice room. */
    private static final Map<String, VanityConnection> connections = new HashMap<>();

    private VanityCalls() {}

    static synchronized void put(String roomId, VanityConnection c) {
        connections.put(roomId, c);
    }

    static synchronized VanityConnection get(String roomId) {
        return connections.get(roomId);
    }

    static synchronized void remove(String roomId, VanityConnection c) {
        if (connections.get(roomId) == c) connections.remove(roomId);
        if (connections.isEmpty()) VanityService.setInCall(null, false);
    }

    static synchronized boolean any() {
        return !connections.isEmpty();
    }

    static PhoneAccountHandle handle(Context ctx) {
        return new PhoneAccountHandle(new ComponentName(ctx, VanityConnectionService.class), "vanity");
    }

    /** Tells Android once that Vanity places its own calls. */
    private static TelecomManager telecom(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return null;
        try {
            TelecomManager tm = (TelecomManager) ctx.getSystemService(Context.TELECOM_SERVICE);
            if (tm == null) return null;
            PhoneAccount account = PhoneAccount.builder(handle(ctx), "Vanity")
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                .setShortDescription("Vanity voice calls")
                .build();
            tm.registerPhoneAccount(account);
            return tm;
        } catch (RuntimeException e) {
            return null;
        }
    }

    static Bundle extras(String roomId, String name) {
        Bundle b = new Bundle();
        b.putString(EXTRA_ROOM, roomId);
        b.putString(EXTRA_NAME, name);
        return b;
    }

    /** A call is ringing for you. True if Android rings it (Vanity then doesn't play its own ring). */
    static boolean ring(Context ctx, String roomId, String name) {
        if (get(roomId) != null) return true;
        TelecomManager tm = telecom(ctx);
        if (tm != null) {
            try {
                if (tm.isIncomingCallPermitted(handle(ctx))) {
                    Bundle extras = new Bundle();
                    extras.putBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS, extras(roomId, name));
                    extras.putAll(extras(roomId, name));
                    tm.addNewIncomingCall(handle(ctx), extras);
                    return true;
                }
            } catch (RuntimeException e) {
                // Falls back to the notification below.
            }
        }
        showIncoming(ctx, roomId, name);
        return false;
    }

    /** You're in a call (you answered, started it, or joined a voice room): the car shows it. */
    static void active(Context ctx, String roomId, String name) {
        VanityConnection existing = get(roomId);
        if (existing != null) {
            existing.becomeActive();
            return;
        }
        TelecomManager tm = telecom(ctx);
        if (tm != null) {
            try {
                Bundle extras = new Bundle();
                extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, handle(ctx));
                extras.putBundle(TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS, extras(roomId, name));
                tm.placeCall(Uri.fromParts("vanity", name, null), extras);
            } catch (RuntimeException e) {
                // Not allowed on this phone: the call still works in Vanity.
            }
        }
        VanityService.setInCall(ctx, true);
    }

    /** The call ended, was answered elsewhere, or stopped ringing. */
    static void end(Context ctx, String roomId, boolean missed) {
        cancelRing(ctx, roomId);
        VanityConnection c = get(roomId);
        if (c != null) c.end(missed);
        if (!any()) VanityService.setInCall(ctx, false);
    }

    static void emit(String type, String roomId, Boolean muted) {
        JSObject data = new JSObject();
        data.put("type", type);
        data.put("roomId", roomId);
        if (muted != null) data.put("muted", muted.booleanValue());
        VanityEvents.emit("callAction", data);
    }

    static int ringId(String roomId) {
        return 0x20000000 | (roomId.hashCode() & 0x1fffffff);
    }

    private static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Calls", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Friends calling you on Vanity");
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        channel.enableVibration(true);
        nm.createNotificationChannel(channel);
    }

    /** The ringing screen: Answer opens Vanity and joins; Decline says no. */
    static void showIncoming(Context ctx, String roomId, String name) {
        ensureChannel(ctx);
        int id = ringId(roomId);
        Intent answer = new Intent(ctx, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra(EXTRA_ANSWER, roomId);
        PendingIntent answerPending = PendingIntent.getActivity(ctx, id, answer, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent full = new Intent(ctx, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent fullPending = PendingIntent.getActivity(ctx, id + 1, full, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent decline = new Intent(ctx, CallActionReceiver.class).setAction(ACTION_DECLINE).putExtra(EXTRA_ROOM, roomId);
        PendingIntent declinePending = PendingIntent.getBroadcast(ctx, id, decline, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Person caller = new Person.Builder().setName(name).setImportant(true).build();
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(ctx.getApplicationInfo().icon)
            .setContentTitle(name)
            .setContentText("Incoming Vanity call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setOngoing(true)
            .setTimeoutAfter(60_000)
            .setFullScreenIntent(fullPending, true)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declinePending, answerPending));
        try {
            NotificationManagerCompat.from(ctx).notify(id, b.build());
        } catch (SecurityException e) {
            // Notifications were turned off: the call still rings inside Vanity.
        }
    }

    static void cancelRing(Context ctx, String roomId) {
        NotificationManagerCompat.from(ctx).cancel(ringId(roomId));
    }
}
