package com.vanity.launcher;

import android.os.Bundle;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

import androidx.annotation.RequiresApi;

/** Android's phone system asks here for the call Vanity told it about (ringing, or one you're in). */
@RequiresApi(26)
public class VanityConnectionService extends ConnectionService {

    private static String[] roomAndName(ConnectionRequest request, String nestedKey) {
        Bundle extras = request.getExtras();
        Bundle inner = extras == null ? null : extras.getBundle(nestedKey);
        Bundle b = inner != null ? inner : extras;
        String room = b == null ? null : b.getString(VanityCalls.EXTRA_ROOM);
        String name = b == null ? null : b.getString(VanityCalls.EXTRA_NAME);
        return new String[] { room, name == null ? "Vanity call" : name };
    }

    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        String[] rn = roomAndName(request, TelecomManager.EXTRA_INCOMING_CALL_EXTRAS);
        if (rn[0] == null) return Connection.createFailedConnection(new android.telecom.DisconnectCause(android.telecom.DisconnectCause.ERROR));
        VanityConnection c = new VanityConnection(this, rn[0], rn[1]);
        c.setRinging();
        return c;
    }

    @Override
    public void onCreateIncomingConnectionFailed(PhoneAccountHandle account, ConnectionRequest request) {
        // Android won't ring it (another call is on): ring with a notification instead.
        String[] rn = roomAndName(request, TelecomManager.EXTRA_INCOMING_CALL_EXTRAS);
        if (rn[0] != null) VanityCalls.showIncoming(this, rn[0], rn[1]);
    }

    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        String[] rn = roomAndName(request, TelecomManager.EXTRA_OUTGOING_CALL_EXTRAS);
        if (rn[0] == null) return Connection.createFailedConnection(new android.telecom.DisconnectCause(android.telecom.DisconnectCause.ERROR));
        VanityConnection c = new VanityConnection(this, rn[0], rn[1]);
        // You're already in the voice room: it is a call in progress at once.
        c.setDialing();
        c.becomeActive();
        return c;
    }
}
