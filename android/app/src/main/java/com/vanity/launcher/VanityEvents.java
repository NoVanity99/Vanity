package com.vanity.launcher;

import com.getcapacitor.JSObject;

/**
 * Sends events from Android's side (a reply typed in the car, a call answered on the car screen)
 * to Vanity's screens, through the plugin while Vanity is running.
 */
final class VanityEvents {
    private static VanityNativePlugin plugin;

    private VanityEvents() {}

    static synchronized void attach(VanityNativePlugin p) {
        plugin = p;
    }

    /** False when Vanity's screens aren't running (Android closed it): nobody can act on it. */
    static synchronized boolean emit(String event, JSObject data) {
        if (plugin == null) return false;
        plugin.emit(event, data);
        return true;
    }
}
