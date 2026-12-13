package com.vanity.launcher;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Decline, from the ringing notification. */
public class CallActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String roomId = intent.getStringExtra(VanityCalls.EXTRA_ROOM);
        if (roomId == null || !VanityCalls.ACTION_DECLINE.equals(intent.getAction())) return;
        VanityCalls.cancelRing(ctx, roomId);
        VanityConnection c = Build.VERSION.SDK_INT >= 26 ? VanityCalls.get(roomId) : null;
        if (c != null) c.onReject();
        else VanityCalls.emit("decline", roomId, null);
    }
}
