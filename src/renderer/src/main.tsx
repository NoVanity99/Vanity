import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { OverlayApp } from './overlay/OverlayApp'
import '@fontsource-variable/inter'
import '@fontsource-variable/outfit'
import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/sora'
import '@fontsource-variable/exo-2'
import '@fontsource-variable/orbitron'
import '@fontsource-variable/jetbrains-mono'
import '@fontsource/rajdhani/500.css'
import '@fontsource/rajdhani/600.css'
import '@fontsource/rajdhani/700.css'
import '@fontsource-variable/manrope'
import '@fontsource-variable/montserrat'
import '@fontsource-variable/nunito'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/plus-jakarta-sans'
import '@fontsource-variable/lexend'
import '@fontsource-variable/rubik'
import '@fontsource-variable/quicksand'
import '@fontsource-variable/oxanium'
import '@fontsource-variable/playfair-display'
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/500.css'
import '@fontsource/poppins/600.css'
import '@fontsource/poppins/700.css'
import '@fontsource/chakra-petch/400.css'
import '@fontsource/chakra-petch/500.css'
import '@fontsource/chakra-petch/600.css'
import '@fontsource/chakra-petch/700.css'
import '@fontsource/kanit/400.css'
import '@fontsource/kanit/500.css'
import '@fontsource/kanit/600.css'
import '@fontsource/kanit/700.css'
import '@fontsource/russo-one/400.css'
import '@fontsource/bebas-neue/400.css'
import '@fontsource/press-start-2p/400.css'
import '@fontsource/audiowide/400.css'
import { ready } from '@platform'
import { applySavedFont, applySavedTheme } from './lib/theme'
import './styles/index.css'

applySavedTheme()
applySavedFont()

// On Android, `ready` resolves once window.vanity (the app's backend) is set up; on desktop the preload already did it.
// The in-game overlay's windows load this same page with ?overlay=voice or ?overlay=notes.
const overlay = new URLSearchParams(location.search).get('overlay')
if (overlay) document.documentElement.classList.add('overlay-window')

void ready.then(() => {
  // Lets the stylesheet adjust for the computer it runs on (the Mac app's traffic lights, for one).
  // Only now: on Android, window.vanity doesn't exist until `ready`.
  document.documentElement.dataset.os = window.vanity.os
  createRoot(document.getElementById('root')!).render(<StrictMode>{overlay === 'voice' || overlay === 'notes' ? <OverlayApp kind={overlay} /> : <App />}</StrictMode>)
})
