import { useEffect, useState } from 'react'
import { Section, Toggle } from './controls'

/**
 * Android only: messages and calls in Android Auto. Android Auto draws them itself, like the
 * car's own messages and phone apps; this keeps Vanity running so they arrive, and explains
 * the one-time setting a copy of Vanity from outside the Play Store needs.
 */
export function AndroidAutoSettings(): React.JSX.Element {
  const [keepAlive, setKeepAlive] = useState(false)
  useEffect(() => {
    void window.vanity.car.keepAlive().then(setKeepAlive)
  }, [])
  const change = (on: boolean): void => {
    setKeepAlive(on)
    void window.vanity.car.keepAlive(on).then(setKeepAlive)
  }
  return (
    <Section
      title="Android Auto"
      description="Messages from friends and group chats show on your car's screen and are read aloud; reply by voice. Vanity calls ring like phone calls, with answer, decline and hang up on the car screen."
    >
      <div className="-mx-3">
        <Toggle
          label="Keep Vanity running in the background"
          hint="So messages and calls still reach your phone and car when Vanity isn't open. Android shows a small “Vanity is running” notification while it's on."
          checked={keepAlive}
          onChange={change}
        />
      </div>
      <p className="mt-4 text-sm font-medium">Once, so Android Auto shows Vanity (it isn't from the Play Store):</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted" data-android-auto-steps>
        <li>Open your phone's Settings and search for <span className="text-text">Android Auto</span>.</li>
        <li>Scroll to the bottom and tap <span className="text-text">Version</span> 10 times, then OK, to turn on developer settings.</li>
        <li>Tap the three dots at the top, then <span className="text-text">Developer settings</span>.</li>
        <li>Turn on <span className="text-text">Unknown sources</span>.</li>
        <li>Allow Vanity's notifications, and connect to your car.</li>
      </ol>
    </Section>
  )
}
