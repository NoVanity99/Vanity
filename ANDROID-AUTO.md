# Vanity in Android Auto

With Vanity on your Android phone and the phone connected to your car, Vanity's **messages and
calls show on the car's screen**, using the car's own messaging and phone screens:

- **Messages** from friends and group chats appear like texts. The car can read them aloud, and
  you reply by voice (or with the car's quick replies). **Mark as read** works too. On the phone,
  the same notifications have a Reply box.
- **Calls:** a friend calling you on Vanity rings like a phone call, and the car shows **Answer**
  and **Decline**. During a call the car shows it like any call: **hang up** and **mute** work
  there. The sound goes through the car's speakers and microphone.

Channel messages aren't sent to the car. Starting a call from the car isn't possible: start it
in Vanity.

## Set up (once)

Vanity comes from GitHub, not the Play Store, so Android Auto hides it until you allow it:

1. On the phone, open **Settings** and search for **Android Auto**.
2. Scroll to the bottom and tap **Version** ten times, then **OK**. That turns on developer
   settings.
3. Tap the **⋮** menu at the top, then **Developer settings**.
4. Turn on **Unknown sources**.
5. In Vanity: **Settings → Playing → Android Auto**, turn on **Keep Vanity running in the
   background**.
6. Allow Vanity's notifications if Android asks, and connect to your car.

## Why "Keep Vanity running"

Vanity doesn't use a push service: it checks for new messages every 15–20 seconds and for calls
every 5 seconds while it's running. Android pauses apps in the background, so without this
switch, messages and calls stop arriving after a while. While it's on, Android shows a small
"Vanity is running" notification. You can hide it under Android's notification settings for
Vanity ("Running in the background").

## If something doesn't show

- **No messages in the car:** check that Vanity's notifications are allowed, that "Unknown
  sources" is on in Android Auto's developer settings, and that the switch above is on. In Vanity,
  **Settings → Customize → Phone notifications** must not be "Never".
- **Calls don't ring in the car:** some phones limit apps that place their own calls. Calls still
  ring in Vanity and on the phone.
