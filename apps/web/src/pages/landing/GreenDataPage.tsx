import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  GREEN_COVERAGE,
  GREEN_DATA_ISSUE_URL,
  greenCoverageGroups,
  type GreenCoverageRegion,
} from '@oga/core'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'

// oga.golf/greens: where green slope maps are live, where open lidar has been
// found, and how anyone can help bring them to their own country.
const OSM_GREEN_WIKI = 'https://wiki.openstreetmap.org/wiki/Tag:golf%3Dgreen'
const OSM_HOLE_WIKI = 'https://wiki.openstreetmap.org/wiki/Tag:golf%3Dhole'
const groups = greenCoverageGroups(GREEN_COVERAGE)

export function GreenDataPage() {
  useDocumentTitle('Green data · OGA')
  return (
    <main style={{ paddingTop: 120, paddingBottom: 80 }}>
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '0 16px' }}>
        <h1
          className="font-serif text-caddie-ink"
          style={{ fontSize: 38, fontWeight: 500, fontStyle: 'italic', letterSpacing: '-0.015em', lineHeight: 1.05, margin: 0 }}
        >
          Bring green maps to your country
        </h1>
        <p className="font-serif text-caddie-ink" style={{ fontSize: 17, lineHeight: 1.55, marginTop: 14, maxWidth: 620 }}>
          OGA shows the slope of a green, free, wherever a public lidar survey covers it. We have the United States and
          parts of Australia. Everywhere else waits on one thing: an open survey we&rsquo;re allowed to use. If you know
          where yours is, tell us.
        </p>
        <div style={{ marginTop: 22, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
          <a className="key key-primary" href={GREEN_DATA_ISSUE_URL} target="_blank" rel="noreferrer noopener">
            Tell us about a source <span className="font-serif" style={{ fontStyle: 'italic' }}>&rarr;</span>
          </a>
          <span className="text-caddie-ink-dim" style={{ fontSize: 13 }}>
            A short form on GitHub. A free account is all it takes.
          </span>
        </div>

        <H2>Where we are</H2>
        <Group title="Live" regions={groups.live} />
        <Group title="Open data found" regions={groups.openData}>
          We&rsquo;ve found a survey with a licence that allows it. These need a test on real greens and a run.
        </Group>
        <Group title="Help wanted" regions={groups.helpWanted}>
          No usable open survey found yet. Your country isn&rsquo;t listed? It&rsquo;s help wanted too.
        </Group>

        <Hr />
        <H2>What we need</H2>
        <ul style={LIST}>
          <Li>
            <strong>A public lidar survey</strong>: a point cloud with ground points, or a bare-earth terrain model (DTM) at
            1 m or finer.
          </Li>
          <Li>
            <strong>Its licence</strong>, and the words in it that allow reuse: we turn the survey into slope maps and show
            them in a free app. Attribution is fine. Non-commercial-only and paid data aren&rsquo;t.
          </Li>
          <Li>
            <strong>Coverage</strong>: the whole country, some regions, or a list of areas.
          </Li>
          <Li>
            <strong>A sample tile</strong>: a download link for one tile over a golf course, so we can test it.
          </Li>
        </ul>

        <Hr />
        <H2>No code needed</H2>
        <ul style={LIST}>
          <Li>
            <strong>Find the portal.</strong> Most national mapping agencies publish lidar on a download site. Search
            &ldquo;lidar download&rdquo; or &ldquo;digital terrain model&rdquo; with your country&rsquo;s name, in your own
            language.
          </Li>
          <Li>
            <strong>Ask your mapping agency.</strong> If the data exists but the licence is unclear, write and ask whether
            slope maps made from it can be shown in a free, open source app. Paste their answer into the form.
          </Li>
          <Li>
            <strong>Map greens in OpenStreetMap.</strong> Our outlines start from OpenStreetMap&rsquo;s greens, so a
            mapped green is a green we can draw. See below.
          </Li>
        </ul>

        <Hr />
        <H2>Draw a green in OpenStreetMap</H2>
        <ol style={{ ...LIST, listStyle: 'decimal' }}>
          <Li>
            Sign in at <ExtLink href="https://www.openstreetmap.org">openstreetmap.org</ExtLink>, find your course and
            press Edit.
          </Li>
          <Li>Draw an area around the putting surface only, not the collar or the fringe.</Li>
          <Li>
            Pick the &ldquo;Putting Green&rdquo; preset, which tags it <Code>golf=green</Code>.
          </Li>
          <Li>
            Draw each hole as a line from the tee to the middle of its green, tagged <Code>golf=hole</Code> with a{' '}
            <Code>ref</Code> for the hole number. That&rsquo;s how we match a green to its hole.
          </Li>
          <Li>Save with a short comment, such as &ldquo;Mapped greens at Example Golf Club&rdquo;.</Li>
        </ol>
        <P>
          The wiki has the details: <ExtLink href={OSM_GREEN_WIKI}>golf=green</ExtLink> and{' '}
          <ExtLink href={OSM_HOLE_WIKI}>golf=hole</ExtLink>. Use only your own knowledge or imagery that OpenStreetMap
          allows; its editor offers the right layers.
        </P>
        <P>
          Already playing with OGA? If a green&rsquo;s outline looks wrong, open the green and tap{' '}
          <strong>Look off? Fix it</strong> to redraw it. Your outline is used on your rounds straight away.
        </P>

        <Footnote>
          OGA is free and open source. Every survey we use is credited on{' '}
          <Link to="/data-sources" style={{ color: '#1F3D2C', textDecoration: 'underline' }}>
            Data sources
          </Link>
          .
        </Footnote>
      </div>
    </main>
  )
}

function Group({ title, regions, children }: { title: string; regions: GreenCoverageRegion[]; children?: ReactNode }) {
  return (
    <section aria-label={title} style={{ marginTop: 22 }}>
      <h3 className="font-sans text-caddie-ink" style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>
        {title} <span className="text-caddie-ink-dim" style={{ fontWeight: 400 }}>· {regions.length}</span>
      </h3>
      {children && (
        <p className="text-caddie-ink-dim" style={{ fontSize: 13, lineHeight: 1.5, margin: '4px 0 0' }}>
          {children}
        </p>
      )}
      <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
        {regions.map((r) => (
          <li key={r.name} style={{ borderBottom: '1px solid #D9D2BF', padding: '12px 0' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
              <span className="font-serif text-caddie-ink" style={{ fontSize: 18, fontWeight: 500 }}>
                {r.name}
              </span>
              {r.state === 'coming' && (
                <span
                  className="text-caddie-ink-dim"
                  style={{ fontSize: 12, border: '1px solid #9F9580', borderRadius: 2, padding: '0 6px' }}
                >
                  Coming
                </span>
              )}
            </div>
            {r.source && (
              <div className="text-caddie-ink" style={{ fontSize: 14, lineHeight: 1.5, marginTop: 2 }}>
                <ExtLink href={r.source.url}>{r.source.name}</ExtLink>
                <span className="text-caddie-ink-dim"> · {r.source.licence}</span>
              </div>
            )}
            {r.note && (
              <div className="text-caddie-ink-dim" style={{ fontSize: 13, lineHeight: 1.5, marginTop: 2 }}>
                {r.note}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

// Local primitives, same shape as DataSourcesPage.
const LIST = { paddingLeft: 20, margin: 0, listStyle: 'disc' } as const

function H2({ children }: { children: ReactNode }) {
  return (
    <h2
      className="font-serif text-caddie-ink"
      style={{ fontSize: 22, fontWeight: 500, fontStyle: 'italic', lineHeight: 1.2, marginTop: 36, marginBottom: 14 }}
    >
      {children}
    </h2>
  )
}

function P({ children }: { children: ReactNode }) {
  return (
    <p className="text-caddie-ink" style={{ fontSize: 15, lineHeight: 1.65, marginTop: 14, marginBottom: 0 }}>
      {children}
    </p>
  )
}

function Li({ children }: { children: ReactNode }) {
  return (
    <li className="text-caddie-ink" style={{ fontSize: 15, lineHeight: 1.6, marginBottom: 10 }}>
      {children}
    </li>
  )
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="font-mono" style={{ fontSize: 14, background: '#EBE5D6', borderRadius: 2, padding: '1px 4px' }}>
      {children}
    </code>
  )
}

function Hr() {
  return <hr style={{ border: 0, borderTop: '1px solid #D9D2BF', margin: '30px 0 0' }} />
}

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" style={{ color: '#1F3D2C', textDecoration: 'underline' }}>
      {children}
    </a>
  )
}

function Footnote({ children }: { children: ReactNode }) {
  return (
    <div
      className="text-caddie-ink-dim"
      style={{ fontSize: 12, borderTop: '1px solid #D9D2BF', paddingTop: 18, marginTop: 36, lineHeight: 1.6 }}
    >
      {children}
    </div>
  )
}
