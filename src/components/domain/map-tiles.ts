const FREE_HOST = 'https://server.arcgisonline.com/ArcGIS/rest/services'
const KEYED_HOST = 'https://ibasemaps-api.arcgis.com/arcgis/rest/services'

/**
 * Satellite pictures with place names on top (Esri). If they do not arrive (blocked, slow, or no picture of this place), the
 * street map takes over, so nobody looks at an empty box. With an ArcGIS Location Platform key the tiles are metered to the
 * owner's account; without one the free public tiles are used.
 */
export function addTiles(
  L: typeof import('leaflet'),
  map: import('leaflet').Map,
  mapKey: string | null | undefined,
  onStreets: () => void,
) {
  const host = mapKey ? KEYED_HOST : FREE_HOST
  const q = mapKey ? `?token=${encodeURIComponent(mapKey)}` : ''
  // satellite pictures of some places stop at a lower zoom: past it the tiles are stretched instead of asking for ones that do not exist
  const imagery = L.tileLayer(`${host}/World_Imagery/MapServer/tile/{z}/{y}/{x}${q}`, {
    maxZoom: 19,
    maxNativeZoom: 17,
    attribution: 'Esri',
  }).addTo(map)
  const places = L.tileLayer(
    `${host}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}${q}`,
    { maxZoom: 19, maxNativeZoom: 17 },
  ).addTo(map)
  let settled = false
  let errors = 0
  const toStreets = () => {
    if (settled) return
    settled = true
    imagery.remove()
    places.remove()
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(map)
    onStreets()
  }
  imagery.on('tileload', () => {
    settled = true
  })
  imagery.on('tileerror', () => {
    errors += 1
    if (errors >= 3) toStreets()
  })
  const timer = window.setTimeout(toStreets, 6000)
  map.on('unload', () => window.clearTimeout(timer))
}
export const TILE_CREDIT = {
  satellite: 'Satellite imagery © Esri and its data providers.',
  roads: 'Roads © openrouteservice.org by HeiGIT, map data © OpenStreetMap contributors.',
  streets: 'Map © OpenStreetMap contributors.',
}
