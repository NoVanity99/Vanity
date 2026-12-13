package com.vanity.launcher;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import androidx.core.app.RemoteInput;

import com.getcapacitor.JSObject;

/** Reply and Mark as read, from a message notification on the phone or on the car screen. */
public class MessageActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String conversation = intent.getStringExtra(Conversations.EXTRA_CONVERSATION);
        if (conversation == null) return;
        JSObject data = new JSObject();
        data.put("conversation", conversation);
        if (Conversations.ACTION_REPLY.equals(intent.getAction())) {
            Bundle results = RemoteInput.getResultsFromIntent(intent);
            CharSequence text = results == null ? null : results.getCharSequence(Conversations.KEY_REPLY);
            if (text == null || text.toString().trim().isEmpty()) {
                Conversations.replied(ctx, conversation, null);
                return;
            }
            data.put("type", "reply");
            data.put("text", text.toString().trim());
            // Vanity sends it and then calls messageReplied, which shows it under their message.
            if (!VanityEvents.emit("messageAction", data)) Conversations.replied(ctx, conversation, null);
        } else if (Conversations.ACTION_READ.equals(intent.getAction())) {
            Conversations.clear(ctx, conversation);
            data.put("type", "read");
            VanityEvents.emit("messageAction", data);
        }
    }
}
