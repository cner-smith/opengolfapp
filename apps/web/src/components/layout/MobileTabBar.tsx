import { Link, NavLink, useLocation } from 'react-router-dom'
import { marksPath, pencilUnderline } from '@oga/core'
import { useActiveRound } from '../../pages/dashboard/ResumeRound'
import './shell.css'
import {
  mdiHomeOutline,
  mdiFormatListBulleted,
  mdiGolf,
  mdiPlay,
  mdiChartLine,
  mdiGolfTee,
} from '@mdi/js'

// Phase 1 of the mobile-web redesign: on phone viewports the desktop sidebar is
// replaced by this fixed bottom tab bar, mirroring the native app's bar
// (#1535): Home · Rounds · Play · Insights · Practice. Icons are the SAME
// Material Community Icons the native app renders via @expo/vector-icons
// (home-outline / format-list-bulleted / golf / play / chart-line / golf-tee)
// — pulled here as SVG path data from @mdi/js so the two platforms draw
// identical glyphs with no drift. Learn, My bag and Profile stay in the
// top-bar menu. Hidden on lg+ (desktop keeps the sidebar).

function MdiIcon({ path }: { path: string }) {
  return (
    <svg width={24} height={24} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

// Mobile's PencilTabButton underline, from the shared pencil geometry, so the
// active tab carries the same graphite hand (SHL-14).
const UNDERLINE = marksPath([{ m: pencilUnderline(), at: 0 }], 1e9)

export function PencilUnderline({ width = 34, height = 8 }: { width?: number | string; height?: number | string }) {
  return (
    <svg
      className="shell-pencil"
      width={width}
      height={height}
      viewBox="-17 -4 34 8"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={UNDERLINE} fill="#353430" opacity={0.9} />
    </svg>
  )
}

type Tab = { to: string; label: string; icon: string; end?: boolean }
const LEFT: Tab[] = [
  { to: '/dashboard', label: 'Home', icon: mdiHomeOutline, end: true },
  { to: '/rounds', label: 'Rounds', icon: mdiFormatListBulleted },
]
const RIGHT: Tab[] = [
  { to: '/insights', label: 'Insights', icon: mdiChartLine },
  { to: '/practice', label: 'Practice', icon: mdiGolfTee },
]

// Starting a round belongs to Play, not Rounds, and Play is never lit (the
// app's bar lights nothing there either).
function isRoundsTabPath(pathname: string): boolean {
  return pathname.startsWith('/rounds') && !pathname.startsWith('/rounds/new')
}

// Learn has no tab, and the app opens it from Practice, so Practice stays lit
// there, as it does on Drills (#1754).
function isLearnPath(pathname: string): boolean {
  return pathname === '/learn' || pathname.startsWith('/learn/')
}

export function MobileTabBar() {
  return (
    <nav
      aria-label="Primary"
      // `flex` belongs in the class list, NOT in the style object below: an
      // inline `display` beats any stylesheet rule short of !important, so
      // `style={{ display: 'flex' }}` silently overrode `lg:hidden` and the
      // bar rendered at EVERY width — including desktop, alongside the
      // sidebar. Both display values must live in the same cascade layer for
      // the breakpoint to win.
      className="flex lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-caddie-surface"
      style={{
        borderTop: '1px solid #D9D2BF',
        // Large text can fill every tab to its label's width; the gap keeps
        // the labels apart (#1771).
        columnGap: 4,
        // Respect the iOS/Android home-indicator inset in mobile browsers.
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
      }}
    >
      {LEFT.map((t) => <TabLink key={t.to} tab={t} />)}
      <PlayTab />
      {RIGHT.map((t) => <TabLink key={t.to} tab={t} />)}
    </nav>
  )
}

function TabLink({ tab: { to, label, icon, end } }: { tab: Tab }) {
  const { pathname } = useLocation()
  const lit = (isActive: boolean) =>
    to === '/rounds' ? isRoundsTabPath(pathname) : isActive || (to === '/practice' && isLearnPath(pathname))
  return (
    <NavLink
      to={to}
      end={end}
      aria-label={label}
      className={({ isActive }) =>
        [
          'flex flex-1 flex-col items-center justify-center transition-colors',
          lit(isActive) ? 'text-caddie-ink' : 'text-caddie-ink-mute hover:text-caddie-ink-dim',
        ].join(' ')
      }
      style={{ gap: 3, paddingTop: 8, paddingBottom: 10, minHeight: 58, position: 'relative' }}
    >
      {({ isActive }) => (
        <>
          <MdiIcon path={icon} />
          <span style={{ fontSize: 11, fontWeight: lit(isActive) ? 600 : 500 }}>{label}</span>
          {lit(isActive) && (
            <span style={{ position: 'absolute', bottom: 3, lineHeight: 0 }}>
              <PencilUnderline />
            </span>
          )}
        </>
      )}
    </NavLink>
  )
}

// Play (#1535): the middle tab, level with the others, on a soft pressed-in
// well (the paper system's latched key), the same as the app. Starts a live
// round, or resumes the open one (amber, label Resume, the rim breathing like
// Home's resume banner; shell.css). Never lit: it opens no page of its own.
function PlayTab() {
  const active = useActiveRound().data ?? null
  return (
    <Link
      to={active ? `/rounds/${active.id}?view=map` : '/rounds/new?mode=live'}
      aria-label={active ? `Resume round at ${active.courseName}, hole ${active.currentHole}` : 'Play a round'}
      className={`shell-play flex flex-1 flex-col items-center justify-center${active ? ' is-resume' : ''}`}
      style={{ gap: 3, paddingTop: 8, paddingBottom: 10, minHeight: 58, position: 'relative' }}
    >
      <span className="shell-play-well" aria-hidden="true" />
      <span className="shell-play-face">
        <MdiIcon path={active ? mdiPlay : mdiGolf} />
      </span>
      <span className="shell-play-face" style={{ fontSize: 11, fontWeight: 500 }}>
        {/* The soft hyphen lets Resume break inside its own tab under large
            text instead of pushing Practice off the screen (#1784). */}
        {active ? 'Re\u00ADsume' : 'Play'}
      </span>
    </Link>
  )
}
