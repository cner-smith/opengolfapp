import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { StoreBadges } from '../../components/landing/StoreBadges'
import { cleanSource, phoneStore, storeLinks } from '../../lib/appLink'

const STORE_NAME = { ios: 'the App Store', android: 'Google Play' } as const

// /app?src=<tag>, the link printed on flyers and cards. A phone is sent on to
// its store; the page always shows both links, so a desktop, or a redirect
// that didn't happen, still has somewhere to go.
export function AppLinkPage() {
  useDocumentTitle('Get the app · OGA')
  const [params] = useSearchParams()
  const links = storeLinks(cleanSource(params.get('src')))
  const store = phoneStore(navigator.userAgent, navigator.maxTouchPoints ?? 0)
  const target = store ? links[store] : null

  useEffect(() => {
    // replace: Back from the store shouldn't land here and bounce again.
    if (target) window.location.replace(target)
  }, [target])

  return (
    <main
      style={{
        minHeight: '78vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '120px 16px 64px',
      }}
    >
      <div style={{ maxWidth: 520, textAlign: 'center' }}>
        <h1
          className="font-serif text-caddie-ink nf-rise nf-head"
          style={{ fontStyle: 'italic', fontWeight: 500, fontSize: 38, letterSpacing: '-0.015em', margin: 0 }}
        >
          OGA on your phone.
        </h1>
        <p className="font-serif text-caddie-ink nf-rise nf-head" style={{ fontSize: 18, lineHeight: 1.5, margin: '14px 0 26px' }}>
          {store
            ? `Opening ${STORE_NAME[store]}…`
            : 'Track every shot, see where you gain and lose strokes, and get a practice plan built from your rounds. Free, with nothing locked away.'}
        </p>
        <StoreBadges
          align="center"
          className="nf-rise nf-keys"
          appStoreUrl={links.ios}
          playStoreUrl={links.android}
        />
        <p className="nf-rise nf-keys" style={{ margin: '22px 0 0', fontSize: 14 }}>
          <Link
            to="/"
            className="text-caddie-ink-dim hover:text-caddie-ink"
            style={{ textDecoration: 'underline', textUnderlineOffset: 3 }}
          >
            Or use it on the web
          </Link>
        </p>
      </div>
    </main>
  )
}
