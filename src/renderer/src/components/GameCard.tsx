import { StopBubble } from './StopBubble'
import { memo } from 'react'
import { Download, Play, Star } from 'lucide-react'
import { notPlayableHere, PLAY_STATUS_LABELS, type Game, type SessionState } from '@shared/types'
import { cn } from '@/lib/cn'
import { STATUS_TONE } from '@/lib/status'
import { formatCompact } from '@/lib/format'
import { useTilt } from '@/hooks/useTilt'
import { CoverArt } from './CoverArt'
import { SourceBadge } from './SourceBadge'

interface Props {
  game: Game
  /** Position in the grid, for the cascade-in animation. */
  index: number
  session?: Exclude<SessionState, 'stopped'>
  /** Current Steam players, always shown in the bottom-left corner of the cover. */
  players?: number
  onOpen: (game: Game) => void
  onPlay: (game: Game) => void
  /** For a game that is owned but not installed. */
  onInstall?: (game: Game) => void
  onMenu: (e: React.MouseEvent, game: Game) => void
  /** Installed in the last few days and not played yet. */
  isNew?: boolean
}

export const GameCard = memo(function GameCard({ game, index, session, players, onOpen, onPlay, onInstall, onMenu, isNew }: Props): React.JSX.Element {
  const dimmed = (game.missing || game.hidden || !game.installed) && !session
  const tilt = useTilt<HTMLDivElement>()

  // A game this computer can't run is greyed out with a label (it can still be opened and edited).
  const notHere = notPlayableHere(game, window.vanity.os)
  return (
    // A div, not a button: it contains the Play button, and buttons can't nest.
    <div
      role="button"
      tabIndex={0}
      aria-label={game.name}
      title={game.name}
      className="animate-card-in group cursor-pointer text-left outline-none"
      style={{ '--i': Math.min(index, 24) } as React.CSSProperties}
      onClick={() => onOpen(game)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen(game)
      }}
      onContextMenu={(e) => onMenu(e, game)}
      onMouseMove={tilt.onMouseMove}
      onMouseLeave={tilt.onMouseLeave}
    >
      <div ref={tilt.ref} className="tilt">
      <div
        className={cn(
          'game-cover relative aspect-[2/3] overflow-hidden rounded-xl bg-surface-2 shadow-lg shadow-black/40 ring-1 ring-white/5',
          'transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.2,0.7,0.2,1)]',
          'group-hover:-translate-y-1.5 group-hover:scale-[1.03] group-hover:shadow-2xl group-hover:shadow-black/70 group-hover:ring-white/25',
          'group-focus-visible:ring-2 group-focus-visible:ring-accent group-active:scale-[1.01]',
          (dimmed || notHere) && game.installed && 'opacity-50 grayscale'
        )}
        data-not-playable={notHere ?? undefined}
      >
        {notHere && <span className="pointer-events-none absolute inset-x-2 bottom-2 z-10 rounded-md bg-black/75 py-1 text-center text-[10px] font-bold uppercase tracking-wider text-white/85 backdrop-blur">{notHere}</span>}
        <CoverArt game={game} className={cn('game-cover-art transition-transform duration-700 ease-out group-hover:scale-[1.06]', !game.installed && !session && 'opacity-45 grayscale')} />

        <div className="game-cover-shine tilt-glare pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
        {/* Light sweep across the cover on hover. */}
        <div className="game-cover-shine pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/15 to-transparent opacity-0 transition duration-700 ease-out group-hover:translate-x-full group-hover:opacity-100" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/70 to-transparent opacity-0 transition duration-300 group-hover:opacity-100" />

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-2">
          <span className="relative">
            <SourceBadge source={game.source} className="bg-black/55 opacity-0 backdrop-blur transition duration-300 group-hover:opacity-100" />
            {isNew && (
              <span data-new-badge className="absolute left-0 top-0 rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-lg shadow-black/40 transition duration-300 group-hover:opacity-0">
                New
              </span>
            )}
          </span>
          <span className="flex flex-col items-end gap-1.5">
            {session === 'running' && <StopBubble gameId={game.id} name={game.name} />}
            {game.favorite && <Star data-status-badge className="size-4 fill-amber-400 text-amber-400 drop-shadow" />}
            {game.playStatus && (
              <span data-status-badge className={cn('rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold ring-1 backdrop-blur', STATUS_TONE[game.playStatus])}>
                {PLAY_STATUS_LABELS[game.playStatus]}
              </span>
            )}
          </span>
        </div>

        {/* How many people are playing right now (Steam), always in the bottom-left corner. It sits above the status strip when there is one. */}
        {players !== undefined && players > 0 && (
          <span
            data-players
            title={`${players.toLocaleString()} playing on Steam right now`}
            className={cn(
              'pointer-events-none absolute left-2 flex items-center gap-1.5 rounded-full bg-black/70 px-2 py-1 text-[11px] font-semibold tabular-nums text-white backdrop-blur',
              session || game.missing || !game.installed ? 'bottom-10' : 'bottom-2'
            )}
          >
            <span className="size-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgb(52_211_153)]" />
            {formatCompact(players)}
          </span>
        )}

        {session ? (
          <span className="absolute inset-x-2 bottom-2 flex items-center gap-1.5">
            <span className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-md bg-emerald-600/90 px-2 py-1.5 text-[11px] font-semibold text-white backdrop-blur">
              <span className="size-1.5 animate-pulse rounded-full bg-white" />
              {session === 'running' ? 'Playing' : 'Starting…'}
            </span>
            {session === 'launching' && <StopBubble gameId={game.id} name={game.name} size="sm" />}
          </span>
        ) : (
          <>
            {game.missing && (
              <span className="absolute inset-x-2 bottom-2 rounded-md bg-black/70 px-2 py-1 text-center text-[11px] font-medium text-accent backdrop-blur transition group-hover:opacity-0">
                Not found
              </span>
            )}
            {!game.installed && (
              <span className="absolute inset-x-2 bottom-2 rounded-md bg-black/70 px-2 py-1 text-center text-[11px] font-medium text-white/80 backdrop-blur transition group-hover:opacity-0">
                Not installed
              </span>
            )}
            {game.installed ? (
              <button
                data-gamepad-play
                tabIndex={-1}
                aria-label={`Play ${game.name}`}
                title="Play"
                onClick={(e) => {
                  e.stopPropagation()
                  onPlay(game)
                }}
                className="absolute bottom-3 right-3 flex size-11 translate-y-3 items-center justify-center rounded-full bg-accent text-white opacity-0 shadow-lg shadow-black/50 transition duration-300 ease-out hover:scale-110 hover:brightness-110 focus-visible:translate-y-0 focus-visible:opacity-100 group-hover:translate-y-0 group-hover:opacity-100"
              >
                <Play className="ml-0.5 size-5 fill-current" />
              </button>
            ) : (
              // Not greyed like the cover behind it: this is the one thing to do with the game.
              <button
                data-gamepad-play
                data-install
                tabIndex={-1}
                aria-label={`Install ${game.name}`}
                title="Install"
                onClick={(e) => {
                  e.stopPropagation()
                  onInstall?.(game)
                }}
                className="absolute inset-x-3 bottom-3 flex h-10 translate-y-3 items-center justify-center gap-2 rounded-full bg-white text-sm font-bold text-black opacity-0 shadow-lg shadow-black/50 transition duration-300 ease-out hover:scale-[1.03] focus-visible:translate-y-0 focus-visible:opacity-100 group-hover:translate-y-0 group-hover:opacity-100"
              >
                <Download className="size-4" /> Install
              </button>
            )}
          </>
        )}
      </div>
      </div>
      <p data-game-name className={cn('mt-2.5 truncate text-sm font-medium transition-colors group-hover:text-text', game.installed ? 'text-text/85' : 'text-muted')}>{game.name}</p>
    </div>
  )
})
