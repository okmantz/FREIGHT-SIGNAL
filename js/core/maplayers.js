// Map layers for the lane map (v24): the ready-made tile servers the map can show, in the order it falls back to when one does not load.
// Pure data. The hosts used here are the same ones allowed in the Content-Security-Policy (index.html and the single-file build);
// a unit test fails if the two ever drift apart. To add a server, add it here AND to img-src in both CSPs.
//
// These are free public tile servers with fair-use policies (no bulk downloading, no heavy automated use). A broker looking at a lane now and then
// is well inside them; if the app is ever sold as a product, switch to a paid tile provider with your own key and change the entries below.

export const TILE_LAYERS = [
  { id: 'streets', label: 'Streets', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', host: 'https://tile.openstreetmap.org', maxZoom: 19, referrerPolicy: 'origin', dark: false,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors' },
  { id: 'light', label: 'Light', url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', host: 'https://*.basemaps.cartocdn.com', subdomains: 'abcd', maxZoom: 20, retina: true, dark: false,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>' },
  { id: 'dark', label: 'Dark', url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', host: 'https://*.basemaps.cartocdn.com', subdomains: 'abcd', maxZoom: 20, retina: true, dark: true,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer">CARTO</a>' },
  { id: 'satellite', label: 'Satellite', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', host: 'https://server.arcgisonline.com', maxZoom: 19, dark: true,
    labels: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Esri, Maxar, Earthstar Geographics and the GIS User Community' },
  { id: 'terrain', label: 'Terrain', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', host: 'https://*.tile.opentopomap.org', subdomains: 'abc', maxZoom: 19, maxNativeZoom: 17, dark: false,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, SRTM &copy; <a href="https://opentopomap.org" target="_blank" rel="noopener noreferrer">OpenTopoMap</a> (CC-BY-SA)' },
];

export const layerById = (id) => TILE_LAYERS.find(l => l.id === id) || null;
/** The layer a person sees first: Streets in a light theme, Dark in a dark one (their own last choice wins over both). */
export const defaultLayerFor = (theme, saved) => (layerById(saved) ? saved : theme === 'light' ? 'streets' : 'dark');
/** What to try next when a layer's tiles will not load (blocked, offline, or the server refused). Never returns a layer already tried. */
export const nextLayer = (tried = []) => { const t = new Set(tried); const order = ['light', 'streets', 'dark', 'satellite', 'terrain']; return order.find(id => !t.has(id)) || ''; };

/** Every host the map needs, for the CSP check in the unit tests. */
export const MAP_IMG_HOSTS = [...new Set(TILE_LAYERS.flatMap(l => [l.host, ...(l.labels ? [new URL(l.labels).origin] : [])]))];
export const MAP_CONNECT_HOSTS = ['https://valhalla1.openstreetmap.de', 'https://router.project-osrm.org'];
