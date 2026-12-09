import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Download, ExternalLink, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import type { UpdateState } from '@shared/types'
import { Button } from './Dialog'
import { checkForUpdate, useUpdate } from '@/state/update'

const RELEASES = 'https://github.com/NoVanity99/Vanity/releases/latest'

/**
 * Installed copies (Windows, Mac, Android) must run the newest Vanity. As soon as a newer version
 * is found, this covers everything, the sign-in pop-up included, and stays until Vanity is
 * updated. There is no way to close it. Copies run from source (developers) are not held up.
 */
export function needsRequiredUpdate(s: UpdateState | null): boolean {
  if (!s || (s.mode !== 'release' && s.mode !== 'apk')) return false
  // A newer version was found: ready to install, or still downloading in the background.
  return s.available || s.progress != null || s.applying !== null
}

export function RequiredUpdate(): React.JSX.Element | null {
  const state = useUpdate()
  const [error, setError] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const show = needsRequiredUpdate(state)
  // While it shows, the keyboard can't reach the launcher behind it.
  useEffect(() => {
    if (!show) return
    const block = (e: KeyboardEvent): void => {
      if (!(e.target instanceof Node) || !document.querySelector('[data-required-update]')?.contains(e.target)) e.stopPropagation()
    }
    window.addEventListener('keydown', block, true)
    return () => window.removeEventListener('keydown', block, true)
  }, [show])
  if (!state || !show) return null

  const busy = state.applying !== null
  const downloading = !state.available && state.progress != null
  const install = async (): Promise<void> => {
    setError(null)
    const res = await window.vanity.update.apply()
    if (res.error !== undefined) setError(res.error)
  }
  const retry = async (): Promise<void> => {
    setRetrying(true)
    setError(null)
    await checkForUpdate().catch(() => {})
    setRetrying(false)
  }
  const problem = error ?? state.error
  const action = state.mode === 'apk' ? 'Update now' : state.downloadUrl ? 'Download the update' : 'Restart to update'

  return createPortal(
    <div className="fixed inset-0 z-[95] flex animate-[fade-in_200ms_ease-out] items-center justify-center bg-black/75 p-4 backdrop-blur-md" data-required-update={downloading ? 'downloading' : 'ready'} role="dialog" aria-modal="true" aria-label="Update Vanity">
      {/* The window can still be moved by its top edge. */}
      <div className="absolute inset-x-0 top-0 h-9 [-webkit-app-region:drag]" />
      <div className="flex max-h-full w-full max-w-xl animate-[dialog-in_220ms_ease-out] flex-col overflow-hidden rounded-3xl border border-white/10 bg-surface/95 shadow-2xl shadow-black/60 ring-1 ring-accent/10">
        <div className="p-7 max-md:p-5">
          <p className="font-display text-2xl font-black tracking-tight">Update Vanity to continue</p>
          <p className="mt-1.5 text-sm text-muted">
            {state.mode === 'apk'
              ? 'A new version of Vanity is out. Tap Update now: Vanity downloads it and Android asks you to install it. Your library is kept.'
              : state.downloadUrl
                ? 'A new version of Vanity is out. Download it, open the .dmg and drag Vanity into Applications again, replacing the old one, then open it. Your library and settings are kept.'
                : downloading
                  ? 'A new version of Vanity is out and is downloading now. When it is ready, restart Vanity to install it. Your library and settings are kept.'
                  : 'The new version is ready. Restart Vanity to install it. Your library and settings are kept.'}
          </p>

          <div className="mt-5 flex items-center gap-3 text-sm">
            <span className="rounded-full bg-white/5 px-3 py-1 font-semibold tabular-nums ring-1 ring-white/10">v{state.current}</span>
            <ArrowRight className="size-4 text-muted" />
            <span className="rounded-full bg-accent/20 px-3 py-1 font-semibold tabular-nums text-text ring-1 ring-accent/40" data-required-version={state.latest ?? ''}>v{state.latest ?? '?'}</span>
          </div>

          {downloading ? (
            <div className="mt-6" data-required-progress={state.progress}>
              <div className="h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${Math.max(3, state.progress ?? 0)}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted">Downloading… {state.progress ?? 0}%</p>
            </div>
          ) : (
            <Button variant="primary" className="mt-6 h-11 w-full justify-center text-base" onClick={() => void install()} disabled={busy} data-required-install>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              {busy ? state.applying : action}
            </Button>
          )}
          {busy && <p className="mt-3 text-xs text-muted">{state.mode === 'apk' ? 'Keep Vanity open. Android asks you to install as soon as the download finishes.' : 'Vanity restarts by itself when the update is installed.'}</p>}

          {problem && !busy && (
            <div className="mt-4 space-y-2 rounded-xl border border-accent/30 bg-accent/10 px-3 py-2.5 text-sm" data-required-problem>
              <p>{problem}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void retry()} disabled={retrying} data-required-retry>
                  {retrying ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Try again
                </Button>
                <a href={RELEASES} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-semibold transition hover:border-white/25">
                  <ExternalLink className="size-4" /> Download it from the website
                </a>
              </div>
            </div>
          )}
        </div>

        {state.notes.length > 0 && (
          <div className="min-h-0 overflow-y-auto border-t border-border px-7 py-5 [scrollbar-width:thin] max-md:px-5">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-muted">
              <Sparkles className="size-3.5 text-accent" /> What's new
            </h3>
            <div className="space-y-4">
              {state.notes.map((n) => (
                <section key={n.version}>
                  <p className="font-display text-sm font-bold">v{n.version}</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-text/85">
                    {n.changes.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
