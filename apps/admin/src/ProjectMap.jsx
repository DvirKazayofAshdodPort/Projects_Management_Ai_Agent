import * as L from 'leaflet';
import { MarkerClusterGroup } from 'leaflet.markercluster';
import { useEffect, useRef } from 'react';
import { STAGES } from './labels.js';
import { createMap } from './maps.js';

// התוכן נבנה כטקסט ולא כ-HTML, כי שמות הפרויקטים מגיעים ממשתמשים.
function projectIcon(project, selected) {
  const element = document.createElement('div');
  element.className = `pin stage-${project.stage}`;
  element.classList.toggle('approximate', project.locationPrecision === 'city');
  element.classList.toggle('selected', selected);
  const mark = document.createElement('span');
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = STAGES[project.stage].mark;
  const name = document.createElement('span');
  name.className = 'sr-only';
  name.textContent = `${project.name}, ${project.city}, שלב ${STAGES[project.stage].label}`;
  element.append(mark, name);
  return new L.DivIcon({ html: element, className: 'pin-box', iconSize: [28, 28] });
}

function clusterIcon(cluster) {
  const element = document.createElement('div');
  element.className = 'cluster';
  element.textContent = cluster.getChildCount();
  const label = document.createElement('span');
  label.className = 'sr-only';
  label.textContent = ' פרויקטים, לחיצה להצגתם';
  element.append(label);
  return new L.DivIcon({ html: element, className: 'pin-box', iconSize: [38, 38] });
}

// fitKey: המפה מתמקדת בתוצאות רק כשהוא משתנה, ולא ברענון הנתונים.
// focus: פרויקט שנבחר מהרשימה, והמפה צריכה להגיע אליו.
export default function ProjectMap({ projects, fitKey, selectedId, focus, onSelect }) {
  const container = useRef(null);
  const view = useRef(null);
  const select = useRef(onSelect);
  useEffect(() => { select.current = onSelect; });

  useEffect(() => {
    const map = createMap(container.current);
    const group = new MarkerClusterGroup({
      iconCreateFunction: clusterIcon, showCoverageOnHover: false, maxClusterRadius: 45,
      animate: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
    map.addLayer(group);
    view.current = { map, group, markers: new Map() };
    return () => {
      view.current = null;
      map.remove();
    };
  }, []);

  // רק נקודות שהשתנו מתעדכנות, כדי שהמפה והנקודות המפוזרות יישארו במקומן.
  useEffect(() => {
    const { group, markers } = view.current;
    const ids = new Set(projects.map((p) => p.id));
    const removed = [];
    const added = [];
    for (const [id, entry] of markers) {
      if (!ids.has(id)) { removed.push(entry.marker); markers.delete(id); }
    }
    for (const project of projects) {
      const place = `${project.lat},${project.lng}`;
      const look = [project.stage, project.name, project.city, project.locationPrecision,
        project.id === selectedId].join('|');
      let entry = markers.get(project.id);
      if (entry && entry.place !== place) {
        removed.push(entry.marker);
        entry = null;
      }
      if (!entry) {
        const marker = new L.Marker([project.lat, project.lng],
          { icon: projectIcon(project, project.id === selectedId), title: project.name });
        marker.on('click', () => select.current(project.id));
        markers.set(project.id, { marker, place, look });
        added.push(marker);
      } else if (entry.look !== look) {
        entry.marker.options.title = project.name;
        entry.marker.setIcon(projectIcon(project, project.id === selectedId));
        entry.look = look;
      }
    }
    if (removed.length) group.removeLayers(removed);
    if (added.length) group.addLayers(added);
  }, [projects, selectedId]);

  useEffect(() => {
    if (fitKey === null || !projects.length) return;
    view.current.map.fitBounds(projects.map((p) => [p.lat, p.lng]), { padding: [40, 40], maxZoom: 15 });
  }, [fitKey]);

  useEffect(() => {
    const entry = focus && view.current.markers.get(focus.id);
    if (entry) view.current.group.zoomToShowLayer(entry.marker);
  }, [focus]);

  return <div ref={container} className="map" dir="ltr" role="region" aria-label="מפת הפרויקטים" />;
}
