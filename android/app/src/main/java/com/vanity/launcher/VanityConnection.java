package com.vanity.launcher;

import android.content.Context;
import android.net.Uri;
import android.telecom.CallAudioState;
import android.telecom.Connection;
import android.telecom.DisconnectCause;
import android.telecom.TelecomManager;

import androidx.annotation.RequiresApi;

/** One Vanity call as Android (and the car) sees it. What the car does with it goes to Vanity. */
@RequiresApi(26)
final class VanityConnection extends Connection {
    private final Context ctx;
    final String roomId;
    private boolean ended;

    VanityConnection(Context ctx, String roomId, String name) {
        this.ctx = ctx.getApplicationContext();
        this.roomId = roomId;
        setConnectionProperties(PROPERTY_SELF_MANAGED);
        setConnectionCapabilities(CAPABILITY_MUTE);
        setAudioModeIsVoip(true);
        setAddress(Uri.fromParts("vanity", name, null), TelecomManager.PRESENTATION_ALLOWED);
        setCallerDisplayName(name, TelecomManager.PRESENTATION_ALLOWED);
        VanityCalls.put(roomId, this);
    }

    @Override
    public void onShowIncomingCallUi() {
        VanityCalls.showIncoming(ctx, roomId, String.valueOf(getCallerDisplayName()));
    }

    @Override
    public void onAnswer() {
        becomeActive();
        VanityCalls.emit("answer", roomId, null);
    }

    @Override
    public void onReject() {
        finish(DisconnectCause.REJECTED);
        VanityCalls.emit("decline", roomId, null);
    }

    @Override
    public void onDisconnect() {
        finish(DisconnectCause.LOCAL);
        VanityCalls.emit("hangup", roomId, null);
    }

    @Override
    public void onAbort() {
        onDisconnect();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onCallAudioStateChanged(CallAudioState state) {
        VanityCalls.emit("mute", roomId, state.isMuted());
    }

    void becomeActive() {
        VanityCalls.cancelRing(ctx, roomId);
        if (getState() != STATE_ACTIVE) setActive();
        VanityService.setInCall(ctx, true);
    }

    /** Ended by Vanity (you left, they hung up, or it stopped ringing). */
    void end(boolean missed) {
        finish(missed ? DisconnectCause.MISSED : DisconnectCause.REMOTE);
    }

    private void finish(int cause) {
        if (ended) return;
        ended = true;
        VanityCalls.cancelRing(ctx, roomId);
        setDisconnected(new DisconnectCause(cause));
        destroy();
        VanityCalls.remove(roomId, this);
    }
}
