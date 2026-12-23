import * as L from 'leaflet';

const ISRAEL = [[29.5, 34.2], [33.3, 35.9]];

export function createMap(element) {
  const map = new L.Map(element, { zoomControl: false, maxBounds: [[27, 31], [36, 39]], minZoom: 7 });
  new L.Control.Zoom({ zoomInTitle: 'הגדלה', zoomOutTitle: 'הקטנה' }).addTo(map);
  new L.TileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  map.fitBounds(ISRAEL);

  const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
  observer.observe(element);
  map.on('unload', () => observer.disconnect());
  return map;
}
