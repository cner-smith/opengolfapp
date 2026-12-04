// Where green slope maps come from, country by country: the list behind
// oga.golf/greens. A region moves from 'coming' to 'live' once its greens are
// loaded; that is a one-word change here.

export type GreenCoverageState = 'live' | 'coming' | 'open-data' | 'help-wanted'

export interface GreenCoverageRegion {
  name: string
  state: GreenCoverageState
  /** Who publishes the lidar or terrain model, and under what licence. */
  source?: { name: string; licence: string; url: string }
  note?: string
}

export const GREEN_DATA_URL = 'https://oga.golf/greens'
export const GREEN_DATA_ISSUE_URL =
  'https://github.com/cner-smith/opengolfapp/issues/new?template=green-data.yml'

export const GREEN_COVERAGE: GreenCoverageRegion[] = [
  {
    name: 'United States',
    state: 'live',
    source: { name: 'USGS 3D Elevation Program', licence: 'Public domain', url: 'https://www.usgs.gov/3d-elevation-program' },
    note: 'Most greens. A few states have gaps where no survey has been flown yet.',
  },
  {
    name: 'Australia: NSW, ACT, Tasmania, South Australia',
    state: 'coming',
    source: { name: 'Geoscience Australia ELVIS', licence: 'CC BY 4.0', url: 'https://elevation.fsdf.org.au/' },
    note: 'About 3,000 greens, loading now. South Australia has gaps.',
  },
  {
    name: 'England',
    state: 'open-data',
    source: { name: 'Environment Agency National LIDAR Programme', licence: 'Open Government Licence v3', url: 'https://environment.data.gov.uk/survey' },
  },
  {
    name: 'Scotland',
    state: 'open-data',
    source: { name: 'Scottish Remote Sensing Portal', licence: 'Open Government Licence', url: 'https://remotesensingdata.gov.scot/' },
    note: 'Most of the country, with newer surveys still being flown.',
  },
  {
    name: 'Wales',
    state: 'open-data',
    source: { name: 'Welsh Government LiDAR 2020–23', licence: 'Open Government Licence', url: 'https://datamap.gov.wales/' },
  },
  {
    name: 'France',
    state: 'open-data',
    source: { name: 'IGN LiDAR HD', licence: 'Licence Ouverte 2.0', url: 'https://geoservices.ign.fr/lidarhd' },
  },
  {
    name: 'Netherlands',
    state: 'open-data',
    source: { name: 'Actueel Hoogtebestand Nederland (AHN)', licence: 'CC0', url: 'https://www.ahn.nl/' },
  },
  {
    name: 'Belgium',
    state: 'open-data',
    source: { name: 'Wallonia, Flanders and Brussels regional lidar', licence: 'CC BY 4.0 and Flanders free reuse licence', url: 'https://geoportail.wallonie.be/' },
  },
  {
    name: 'Denmark',
    state: 'open-data',
    source: { name: 'Klimadatastyrelsen DHM', licence: 'CC BY 4.0', url: 'https://dataforsyningen.dk/' },
  },
  {
    name: 'Switzerland',
    state: 'open-data',
    source: { name: 'swisstopo swissSURFACE3D', licence: 'swisstopo open government data terms', url: 'https://www.swisstopo.admin.ch/en/height-model-swisssurface3d' },
  },
  {
    name: 'Germany',
    state: 'open-data',
    source: { name: 'State survey offices', licence: 'dl-de/zero, dl-de/by 2.0 or CC BY 4.0', url: 'https://www.opengeodata.nrw.de/' },
    note: 'State by state. Point clouds are open in NRW, Bavaria, Berlin, Brandenburg, Saxony, Rhineland-Palatinate, Thuringia and Saarland; most others publish a 1 m terrain model.',
  },
  {
    name: 'Spain',
    state: 'open-data',
    source: { name: 'CNIG PNOA-LiDAR', licence: 'CC BY 4.0', url: 'https://centrodedescargas.cnig.es/' },
    note: 'Open, but downloads are one file at a time behind a bot check.',
  },
  {
    name: 'Portugal',
    state: 'open-data',
    source: { name: 'Direção-Geral do Território LiDAR', licence: 'CC BY 4.0', url: 'https://cdd.dgterritorio.gov.pt/' },
    note: 'Mainland, with a free account.',
  },
  {
    name: 'New Zealand',
    state: 'open-data',
    source: { name: 'LINZ elevation data', licence: 'CC BY 4.0', url: 'https://data.linz.govt.nz/' },
  },
  {
    name: 'Canada',
    state: 'open-data',
    source: { name: 'NRCan CanElevation and provincial lidar', licence: 'Open Government Licence – Canada and provincial licences', url: 'https://open.canada.ca/' },
    note: 'Project by project: good around Toronto, Ottawa, Montréal, Vancouver and in New Brunswick; gaps elsewhere.',
  },
  {
    name: 'Australia: Queensland',
    state: 'open-data',
    source: { name: 'Queensland Government lidar', licence: 'CC BY-SA', url: 'https://elevation.fsdf.org.au/' },
    note: 'Share-alike: slope maps made from it would carry the same licence.',
  },
  {
    name: 'Norway',
    state: 'open-data',
    source: { name: 'Kartverket DTM1', licence: 'CC BY 4.0', url: 'https://hoydedata.no/' },
  },
  {
    name: 'Sweden',
    state: 'open-data',
    source: { name: 'Lantmäteriet 1 m terrain model', licence: 'CC BY 4.0', url: 'https://www.lantmateriet.se/' },
    note: 'Built from thin lidar; it needs a test on real greens first.',
  },
  {
    name: 'Poland',
    state: 'open-data',
    source: { name: 'GUGiK lidar', licence: 'Free for any use', url: 'https://www.geoportal.gov.pl/' },
  },
  {
    name: 'Japan',
    state: 'open-data',
    source: { name: 'G-Spatial Information Center (Tokyo, Shizuoka)', licence: 'CC BY 4.0', url: 'https://www.geospatial.jp/' },
    note: 'Some regions only.',
  },
  { name: 'Ireland', state: 'help-wanted', note: 'No national lidar yet. The open terrain model is patchy and mostly 2 m.' },
  { name: 'Northern Ireland', state: 'help-wanted', note: 'Open lidar is old and covers a small part.' },
  { name: 'Australia: Victoria', state: 'help-wanted', note: 'The open lidar is non-commercial only; the rest is paid.' },
  { name: 'Australia: Western Australia', state: 'help-wanted', note: 'Lidar is paid.' },
  { name: 'Austria', state: 'help-wanted', note: 'The national terrain model is too coarse for greens. A state survey may do.' },
  { name: 'Italy', state: 'help-wanted', note: 'Some regions publish terrain models; no national source found.' },
  { name: 'Finland', state: 'help-wanted', note: 'Open lidar is too thin for greens; the denser survey is paid.' },
  { name: 'Czechia', state: 'help-wanted', note: 'The open terrain model is old and may be too coarse.' },
  { name: 'South Africa', state: 'help-wanted', note: 'Only a 5 m model for Cape Town found.' },
]

export interface GreenCoverageGroups {
  live: GreenCoverageRegion[]
  openData: GreenCoverageRegion[]
  helpWanted: GreenCoverageRegion[]
}

/** The page's three lists, each A–Z; 'coming' sits with Live, after the live ones. */
export function greenCoverageGroups(regions: GreenCoverageRegion[]): GreenCoverageGroups {
  const byName = (a: GreenCoverageRegion, b: GreenCoverageRegion) => a.name.localeCompare(b.name)
  const pick = (...states: GreenCoverageState[]) => regions.filter((r) => states.includes(r.state)).sort(byName)
  return {
    live: [...pick('live'), ...pick('coming')],
    openData: pick('open-data'),
    helpWanted: pick('help-wanted'),
  }
}

/** The in-app line under "Outline only" when no survey covers the green (not when our own check hid it). */
export function greenDataHelpShown(lidar: 'loading' | 'none' | 'error', note: string | null): boolean {
  return lidar === 'none' && note == null
}

export const GREEN_DATA_HELP_LINE = 'Help bring green data to your country ›'
