import * as L from 'leaflet';
import { useEffect, useRef } from 'react';
import { createMap } from './maps.js';

export default function LocationPicker({ lat, lng, onPick }) {
  const container = useRef(null);
  const view = useRef(null);
  const pick = useRef(onPick);
  useEffect(() => { pick.current = onPick; });

  useEffect(() => {
    const map = createMap(container.current);
    map.on('click', ({ latlng }) =>
      pick.current(Number(latlng.lat.toFixed(5)), Number(latlng.lng.toFixed(5))));
    view.current = { map, marker: null };
    return () => {
      view.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    const { map, marker } = view.current;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      marker?.remove();
      view.current.marker = null;
    } else if (marker) {
      marker.setLatLng([lat, lng]);
    } else {
      const icon = new L.DivIcon({ className: 'picker-pin', iconSize: [20, 20] });
      view.current.marker = new L.Marker([lat, lng], { icon, interactive: false, keyboard: false }).addTo(map);
      map.setView([lat, lng], 15);
    }
  }, [lat, lng]);

  return <div ref={container} className="map picker" dir="ltr" role="region" aria-label="בחירת מיקום על המפה" />;
}
