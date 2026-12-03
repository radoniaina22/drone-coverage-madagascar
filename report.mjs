// Printable study report, built on demand from the current coverage state.
import { APP_COPYRIGHT, APP_NAME } from './about.mjs';
import { portColor } from './coverage.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const formatKm = value => value.toFixed(1).replace('.', ',');
const alphabetical = (a, b) => a.localeCompare(b, 'fr');

export function routeText(route) {
  const messages = {
    missing_origin: 'Chef-lieu non identifié',
    no_origin_road: 'Aucun segment routable à 1 km du départ',
    no_destination_road: 'Aucun segment routable à 1 km du CSB',
    no_route: 'Aucun trajet trouvé'
  };
  return route?.status === 'ok'
    ? `${formatKm(route.distance / 1000)} km par route`
    : messages[route?.status] || 'Trajet non calculé';
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

/* Equirectangular projection corrected by cos(lat) so coverage circles stay round. */
function projector(bounds, width, height, padding) {
  const k = Math.cos(((bounds.south + bounds.north) / 2) * Math.PI / 180);
  const spanX = (bounds.east - bounds.west) * k;
  const spanY = bounds.north - bounds.south;
  const scale = Math.min((width - 2 * padding) / spanX, (height - 2 * padding) / spanY);
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  return {
    point: ([lon, lat]) => [offsetX + (lon - bounds.west) * k * scale, offsetY + (bounds.north - lat) * scale],
    kmToPx: km => (km / 111.32) * scale
  };
}

function figure(title, caption, width, height, draw) {
  const box = el('figure', 'rp-figure');
  const drawing = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': title });
  draw(drawing);
  box.append(drawing, el('figcaption', '', caption));
  return box;
}

function drawCoverage(drawing, points, project, ports, { dotRadius, showLabels }) {
  for (const port of ports) {
    const [cx, cy] = project.point(port.coordinates);
    const color = portColor(port, 'light');
    drawing.append(svg('circle', { cx, cy, r: project.kmToPx(port.radiusKm), class: 'rp-zone', style: `stroke:${color};fill:${color}` }));
  }
  const others = svg('g', { class: 'rp-dot' });
  const covered = svg('g', { class: 'rp-dot-covered' });
  for (const csb of points) {
    const [x, y] = project.point(csb.coordinates);
    if (csb.covered) covered.append(svg('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: dotRadius * 1.25, style: `fill:${portColor(csb.serving.port, 'light')}` }));
    else others.append(svg('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: dotRadius }));
  }
  drawing.append(others, covered);
  for (const port of ports) {
    const [cx, cy] = project.point(port.coordinates);
    const r = project.kmToPx(port.radiusKm);
    const size = Math.max(5, dotRadius * 2.6);
    drawing.append(svg('circle', { cx, cy, r: size, class: 'rp-center', style: `fill:${portColor(port, 'light')}` }));
    const number = svg('text', { x: cx, y: cy + size * 0.38, 'text-anchor': 'middle', class: 'rp-port-num', 'font-size': size * 1.1 });
    number.textContent = String(port.slot + 1);
    drawing.append(number);
    if (showLabels) {
      drawing.append(svg('line', { x1: cx + size, y1: cy, x2: cx + r, y2: cy, class: 'rp-radius' }));
      const label = svg('text', { x: cx + (r + size) / 2, y: cy - 6, 'text-anchor': 'middle', class: 'rp-label' });
      label.textContent = `${port.radiusKm} km`;
      drawing.append(label);
    }
  }
}

function northArrow(drawing, x, y) {
  const group = svg('g', { class: 'rp-north', transform: `translate(${x} ${y})` });
  group.append(svg('path', { d: 'M0 -14 L6 4 L0 0 L-6 4 Z' }));
  const label = svg('text', { x: 0, y: 17, 'text-anchor': 'middle' });
  label.textContent = 'N';
  group.append(label);
  drawing.append(group);
}

function kpi(value, label) {
  const box = el('div', 'rp-kpi');
  box.append(el('strong', '', value), el('span', '', label));
  return box;
}

function section(title, number) {
  const box = el('section', 'rp-section');
  const heading = el('h2');
  heading.append(el('span', 'rp-num', number), document.createTextNode(title));
  box.append(heading);
  return box;
}

function table(headers, rows, className = 'rp-table') {
  const node = el('table', className);
  const head = el('thead');
  const headRow = el('tr');
  for (const label of headers) headRow.append(el('th', '', label));
  head.append(headRow);
  const body = el('tbody');
  for (const cells of rows) {
    const row = el('tr');
    for (const cell of cells) row.append(cell instanceof Node ? cell : el('td', typeof cell === 'number' ? 'rp-n' : '', String(cell)));
    body.append(row);
  }
  node.append(head, body);
  return node;
}

function circleBounds(ports, margin) {
  const bounds = { west: Infinity, east: -Infinity, south: Infinity, north: -Infinity };
  for (const { coordinates: [lon, lat], radiusKm } of ports) {
    const dLat = (radiusKm * margin) / 111.32;
    const dLon = dLat / Math.cos(lat * Math.PI / 180);
    bounds.west = Math.min(bounds.west, lon - dLon);
    bounds.east = Math.max(bounds.east, lon + dLon);
    bounds.south = Math.min(bounds.south, lat - dLat);
    bounds.north = Math.max(bounds.north, lat + dLat);
  }
  return bounds;
}

/**
 * @param {HTMLElement} container
 * @param {{ establishments: any[], covered: any[], ports: any[], portStats: Map<string, any>, overlap: number,
 *           routeResults: Map<any, any> | null, routeRunning: boolean }} state
 */
export function buildReport(container, { establishments, covered, ports, portStats, overlap, exclusions = [], studyName = '', routeResults, routeRunning }) {
  const now = new Date();
  container.replaceChildren();

  /* Header */
  const header = el('header', 'rp-header');
  const brand = el('div', 'rp-brand');
  brand.append(el('span', 'rp-mark'), el('span', '', 'drone'), el('em', '', 'coverage'));
  const meta = el('div', 'rp-meta');
  meta.append(el('span', '', 'Rapport d’étude de faisabilité'), el('span', '', now.toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })));
  header.append(brand, meta);
  container.append(header);

  const title = el('div', 'rp-title');
  const h1 = el('h1');
  h1.append(document.createTextNode('Couverture de livraison par drone '), el('em', '', '— Madagascar'));
  if (studyName) title.append(el('div', 'rp-study', studyName));
  title.append(h1, el('p', '', 'Établissements de santé de base (CSB1 et CSB2) situés dans le rayon de vol d’au moins un drone port.'));
  container.append(title);

  if (!ports.length) {
    container.append(el('p', 'rp-empty', 'Aucun drone port n’est défini. Placez au moins un drone port sur la carte avant d’imprimer le rapport.'));
    return;
  }

  const districtCount = new Set(covered.filter(c => c.district).map(c => `${c.region || ''}\u0000${c.district}`)).size;
  const regionCount = new Set(covered.filter(c => c.region).map(c => c.region)).size;
  const share = establishments.length ? (covered.length / establishments.length) * 100 : 0;
  let n = 0;
  const next = () => String(++n).padStart(2, '0');

  /* Parameters & summary */
  const summary = section('Paramètres et synthèse', next());
  const params = el('dl', 'rp-params');
  for (const [term, value] of [
    ['Drone ports', `${ports.length}`],
    ['CSB analysés', establishments.length.toLocaleString('fr-FR')],
    ['Couverts par plusieurs ports', `${overlap} CSB`],
    ['Districts exclus', exclusions.length
      ? `${exclusions.map(entry => entry.district).join(', ')} (${exclusions.reduce((sum, entry) => sum + entry.count, 0)} CSB retirés)`
      : 'Aucun'],
    ['Calcul routier', routeResults ? (routeRunning ? 'En cours — résultats partiels' : 'Effectué') : 'Non effectué']
  ]) params.append(el('dt', '', term), el('dd', '', value));
  const kpis = el('div', 'rp-kpis');
  kpis.append(
    kpi(covered.length.toLocaleString('fr-FR'), 'CSB couverts'),
    kpi(`${share > 0 && share < 1 ? '<1' : Math.round(share)} %`, 'des CSB analysés'),
    kpi(String(districtCount), 'Districts'),
    kpi(String(regionCount), 'Régions')
  );
  summary.append(params, kpis);
  container.append(summary);

  /* Drone ports */
  const portSection = section('Drone ports', next());
  portSection.append(table(['N°', 'Nom', 'Position (lat., long.)', 'Rayon', 'CSB dans le rayon', 'CSB desservis', 'Uniquement ce port'], ports.map(port => {
    const stats = portStats.get(port.id);
    const swatch = el('td');
    const badge = el('span', 'rp-port-badge', String(port.slot + 1));
    badge.style.background = portColor(port, 'light');
    swatch.append(badge);
    return [swatch, port.name, `${port.coordinates[1].toFixed(4)}°, ${port.coordinates[0].toFixed(4)}°`, `${port.radiusKm} km`, stats.covered, stats.served, stats.exclusive];
  }), 'rp-table rp-ports'), el('p', 'rp-note', 'Un CSB est desservi par le port le plus proche parmi ceux dont le rayon l’atteint. « Uniquement ce port » : CSB qui ne seraient plus couverts sans ce port.'));
  container.append(portSection);

  /* Maps */
  const maps = section('Cartographie', next());
  const figures = el('div', 'rp-figures');
  // National view: every CSB plus every coverage circle, so ports at sea are not clipped.
  const bounds = establishments.reduce((b, { coordinates: [lon, lat] }) => ({
    west: Math.min(b.west, lon), east: Math.max(b.east, lon), south: Math.min(b.south, lat), north: Math.max(b.north, lat)
  }), circleBounds(ports, 1));
  figures.append(figure('Vue nationale', 'Vue nationale — position des drone ports', 200, 360, drawing => {
    drawCoverage(drawing, establishments, projector(bounds, 200, 360, 12), ports, { dotRadius: 1.1, showLabels: false });
    northArrow(drawing, 180, 26);
  }));
  const zone = circleBounds(ports, 1.2);
  const inZone = establishments.filter(({ coordinates: [lon, lat] }) => lon >= zone.west && lon <= zone.east && lat >= zone.south && lat <= zone.north);
  figures.append(figure('Zones de couverture', `Zones de couverture — ${covered.length} CSB couverts par ${ports.length} drone port${ports.length > 1 ? 's' : ''}`, 400, 360, drawing => {
    drawCoverage(drawing, inZone, projector(zone, 400, 360, 10), ports, { dotRadius: inZone.length > 600 ? 1.6 : 2.4, showLabels: true });
    northArrow(drawing, 380, 26);
  }));
  const legend = el('div', 'rp-legend');
  for (const port of ports) {
    const item = el('span');
    const swatch = el('i', 'rp-sw-covered');
    swatch.style.background = portColor(port, 'light');
    item.append(swatch, document.createTextNode(`${port.name} (${port.radiusKm} km)`));
    legend.append(item);
  }
  const other = el('span');
  other.append(el('i', 'rp-sw-point'), document.createTextNode('CSB hors zone'));
  legend.append(other);
  maps.append(figures, legend);
  container.append(maps);

  /* Group covered CSB by region / district */
  const regions = new Map();
  for (const csb of covered) {
    const region = csb.region || 'Région non déterminée';
    const district = csb.district || 'District non déterminé';
    if (!regions.has(region)) regions.set(region, new Map());
    if (!regions.get(region).has(district)) regions.get(region).set(district, []);
    regions.get(region).get(district).push(csb);
  }
  const sortedRegions = [...regions].sort((a, b) => alphabetical(a[0], b[0]));

  /* Breakdown by region */
  const breakdown = section('Répartition par région', next());
  if (!covered.length) {
    breakdown.append(el('p', 'rp-empty', 'Aucun CSB n’est situé dans les zones de couverture.'));
  } else {
    breakdown.append(table(['Région', 'Districts', 'CSB couverts', 'Part'], sortedRegions.map(([region, districts]) => {
      const total = [...districts.values()].reduce((sum, list) => sum + list.length, 0);
      const shareCell = el('td');
      const shareBox = el('div', 'rp-bar-cell');
      const bar = el('span', 'rp-bar');
      bar.style.width = `${Math.max(0.5, (total / covered.length) * 30)}mm`;
      shareBox.append(bar, el('span', '', `${Math.round((total / covered.length) * 100)} %`));
      shareCell.append(shareBox);
      return [region, districts.size, total, shareCell];
    })), el('p', 'rp-note', 'Les catégories « non déterminée » regroupent les CSB situés hors des limites administratives fournies ; elles ne sont pas comptées comme districts ou régions connus.'));
  }
  container.append(breakdown);

  /* Road accessibility */
  if (routeResults) {
    const routes = section('Accessibilité routière', next());
    const values = [...routeResults.values()];
    const count = status => values.filter(result => result.status === status).length;
    const successful = values.filter(result => result.status === 'ok');
    const routeKpis = el('div', 'rp-kpis');
    routeKpis.append(kpi(`${successful.length} / ${covered.length}`, 'trajets calculés'));
    if (successful.length) {
      const mean = successful.reduce((total, result) => total + result.distance, 0) / successful.length / 1000;
      routeKpis.append(kpi(`${formatKm(mean)} km`, 'distance moyenne des trajets calculés'));
    }
    const list = el('table', 'rp-table rp-table-compact');
    const body = el('tbody');
    for (const [label, value] of [
      ['Sans chef-lieu identifié', count('missing_origin')],
      ['CSB avec départ non raccordé au réseau (1 km)', count('no_origin_road')],
      ['CSB non raccordés au réseau (1 km)', count('no_destination_road')],
      ['Trajets introuvables', count('no_route')],
      ['Non calculés', covered.length - values.length],
      ['Associés à un chef-lieu hors limite du district (à vérifier)', values.filter(result => result.origin?.outsideBoundary).length]
    ]) {
      const row = el('tr');
      row.append(el('td', '', label), el('td', 'rp-n', String(value)));
      body.append(row);
    }
    list.append(body);
    routes.append(routeKpis, list, el('p', 'rp-note', 'Origine : chef-lieu de chaque district, distances précalculées avec le profil voiture OSRM sur le réseau OpenStreetMap. Distances estimées sans garantie de praticabilité ; un trajet introuvable ne prouve pas une impossibilité d’accès.'));
    container.append(routes);
  }

  /* Detailed list */
  if (covered.length) {
    const detail = section('Liste des établissements couverts', next());
    const columns = ['Établissement', 'District', 'Drone port', 'Vol d’oiseau'];
    if (routeResults) columns.push('Distance routière');
    const node = el('table', 'rp-table rp-list');
    const head = el('thead');
    const headRow = el('tr');
    for (const label of columns) headRow.append(el('th', '', label));
    head.append(headRow);
    const body = el('tbody');
    for (const [region, districts] of sortedRegions) {
      const regionRow = el('tr', 'rp-group');
      const regionCell = el('td', '', region);
      regionCell.colSpan = columns.length;
      regionRow.append(regionCell);
      body.append(regionRow);
      for (const [district, csbs] of [...districts].sort((a, b) => alphabetical(a[0], b[0]))) {
        for (const csb of [...csbs].sort((a, b) => alphabetical(a.name, b.name))) {
          const row = el('tr');
          const portCell = el('td', '', csb.serving.port.name + (csb.covering.length > 1 ? ` (+${csb.covering.length - 1})` : ''));
          row.append(el('td', '', csb.name), el('td', '', district), portCell, el('td', 'rp-n', `${formatKm(csb.serving.distance)} km`));
          if (routeResults) {
            const route = routeResults.get(csb);
            row.append(el('td', route?.status === 'ok' ? 'rp-n' : 'rp-muted', route?.status === 'ok' ? `${formatKm(route.distance / 1000)} km` : routeText(route)));
          }
          body.append(row);
        }
      }
    }
    node.append(head, body);
    detail.append(node, el('p', 'rp-note', '« (+n) » : CSB également dans le rayon de n autre(s) port(s). La distance indiquée est celle au port desservant.'));
    container.append(detail);
  }

  /* Methodology */
  const method = section('Méthodologie et limites', '—');
  const notes = el('ul', 'rp-notes');
  for (const text of [
    'Distances calculées à vol d’oiseau (formule de Haversine), sans prise en compte du relief, de la météo, de l’autonomie réelle, de la réglementation ni des zones interdites.',
    'Chaque CSB couvert est rattaché au drone port le plus proche dont le rayon l’atteint.',
    'Les CSB des districts exclus de l’étude ne sont pas comptés comme couverts, même lorsqu’ils sont dans un rayon ; ils figurent en gris sur les cartes.',
    'Régions et districts déduits des coordonnées par intersection avec les limites administratives fournies par l’utilisateur (23 régions, 114 districts) ; attributions indicatives.',
    'Une zone administrative concernée contient au moins un CSB couvert ; elle n’est pas nécessairement entièrement dans les rayons.',
    'Ce rapport est un outil d’aide à la planification et ne constitue pas une validation opérationnelle.'
  ]) notes.append(el('li', '', text));
  method.append(notes);
  container.append(method);

  container.append(el('footer', 'rp-footer', `Généré par ${APP_NAME} · ${now.toLocaleDateString('fr-FR')} · Établissements et limites fournis par l’utilisateur. · ${APP_COPYRIGHT}`));
}
