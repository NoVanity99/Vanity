package com.vanity.launcher;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.util.Base64;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;
import androidx.core.graphics.drawable.IconCompat;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Chats as Android "conversation" notifications: one per friend or group chat, with the last few
 * messages, a Reply action (typed on the phone, or spoken in the car) and Mark as read. This is
 * the shape Android Auto needs to read messages aloud and take a spoken reply on the car screen.
 */
final class Conversations {
    static final String CHANNEL = "vanity_messages";
    static final String KEY_REPLY = "vanity_reply";
    static final String ACTION_REPLY = "com.vanity.launcher.REPLY";
    static final String ACTION_READ = "com.vanity.launcher.MARK_READ";
    static final String EXTRA_CONVERSATION = "conversation";
    /** How many recent messages a notification shows. */
    private static final int KEEP = 8;

    private static final class Message {
        final String sender;
        final String senderKey;
        final String text;
        final long at;
        final boolean mine;

        Message(String sender, String senderKey, String text, long at, boolean mine) {
            this.sender = sender;
            this.senderKey = senderKey;
            this.text = text;
            this.at = at;
            this.mine = mine;
        }
    }

    private static final class Chat {
        String title;
        boolean group;
        final List<Message> messages = new ArrayList<>();
        final Map<String, Bitmap> avatars = new HashMap<>();
    }

    private static final Map<String, Chat> chats = new HashMap<>();

    private Conversations() {}

    /** A new message from someone. `conversation` is "chat:<friend id>" or "group:<group id>". */
    static synchronized boolean post(Context ctx, String conversation, String title, boolean group, String sender, String senderKey, String text, long at, String avatarDataUrl) {
        if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) return false;
        Chat chat = chats.get(conversation);
        if (chat == null) {
            chat = new Chat();
            chats.put(conversation, chat);
        }
        chat.title = title;
        chat.group = group;
        Bitmap avatar = decode(avatarDataUrl);
        if (avatar != null) chat.avatars.put(senderKey, avatar);
        add(chat, new Message(sender, senderKey, text, at, false));
        show(ctx, conversation, chat, false);
        return true;
    }

    /** Your reply went out: it shows under theirs, and the notification stops waiting. */
    static synchronized void replied(Context ctx, String conversation, String text) {
        Chat chat = chats.get(conversation);
        if (chat == null) return;
        if (text != null && !text.isEmpty()) add(chat, new Message("You", "me", text, System.currentTimeMillis(), true));
        show(ctx, conversation, chat, true);
    }

    /** Read (here, in the car, or in Vanity): the notification goes away. */
    static synchronized void clear(Context ctx, String conversation) {
        chats.remove(conversation);
        NotificationManagerCompat.from(ctx).cancel(id(conversation));
    }

    private static void add(Chat chat, Message m) {
        chat.messages.add(m);
        while (chat.messages.size() > KEEP) chat.messages.remove(0);
    }

    static int id(String conversation) {
        return 0x40000000 | (conversation.hashCode() & 0x3fffffff);
    }

    private static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Messages", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Messages from friends and group chats (also shown in Android Auto)");
        nm.createNotificationChannel(channel);
    }

    private static void show(Context ctx, String conversation, Chat chat, boolean silent) {
        ensureChannel(ctx);
        int id = id(conversation);
        Person me = new Person.Builder().setName("You").setKey("me").build();
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(me);
        if (chat.group) style.setConversationTitle(chat.title);
        style.setGroupConversation(chat.group);
        for (Message m : chat.messages) {
            Person who = me;
            if (!m.mine) {
                Person.Builder p = new Person.Builder().setName(m.sender).setKey(m.senderKey);
                Bitmap avatar = chat.avatars.get(m.senderKey);
                if (avatar != null) p.setIcon(IconCompat.createWithBitmap(avatar));
                who = p.build();
            }
            style.addMessage(new NotificationCompat.MessagingStyle.Message(m.text, m.at, who));
        }

        // Tapping it opens the chat in Vanity.
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra("vanityAction", conversation);
        PendingIntent openPending = PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        // Reply: a typed or spoken answer comes back through MessageActionReceiver.
        Intent reply = new Intent(ctx, MessageActionReceiver.class).setAction(ACTION_REPLY).putExtra(EXTRA_CONVERSATION, conversation);
        int replyFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent replyPending = PendingIntent.getBroadcast(ctx, id, reply, replyFlags);
        RemoteInput input = new RemoteInput.Builder(KEY_REPLY).setLabel("Reply").build();
        NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(IconCompat.createWithResource(ctx, android.R.drawable.ic_menu_send), "Reply", replyPending)
            .addRemoteInput(input)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
            .setShowsUserInterface(false)
            .build();

        Intent read = new Intent(ctx, MessageActionReceiver.class).setAction(ACTION_READ).putExtra(EXTRA_CONVERSATION, conversation);
        PendingIntent readPending = PendingIntent.getBroadcast(ctx, id, read, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Action readAction = new NotificationCompat.Action.Builder(IconCompat.createWithResource(ctx, android.R.drawable.ic_menu_view), "Mark as read", readPending)
            .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
            .setShowsUserInterface(false)
            .build();

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(ctx.getApplicationInfo().icon)
            .setStyle(style)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openPending)
            .setAutoCancel(true)
            .setSilent(silent)
            .addAction(replyAction)
            .addInvisibleAction(readAction);
        try {
            NotificationManagerCompat.from(ctx).notify(id, b.build());
        } catch (SecurityException e) {
            // Notifications were turned off.
        }
    }

    /** A picture sent as a data: address (small: the server keeps avatars small), or null. */
    private static Bitmap decode(String dataUrl) {
        if (dataUrl == null || !dataUrl.startsWith("data:image/")) return null;
        int comma = dataUrl.indexOf(',');
        if (comma < 0 || dataUrl.length() > 400_000) return null;
        try {
            byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT);
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
