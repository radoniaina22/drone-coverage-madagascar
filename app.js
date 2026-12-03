import { prepareBoundaries } from './geo.mjs';
import { searchPlaces } from './places.mjs';
import { alignDistrictOrigins, calculateRoutes, parseOrigins } from './routes.mjs';
import { buildReport, routeText } from './report.mjs';
import { createXlsx, XLSX_MIME } from './xlsx.mjs';
import { buildWorkbookSheets } from './workbook.mjs';
import { dataFingerprint, DEFAULT_STUDY_NAME, localDate, MAX_STUDY_BYTES, parseStudy, serializeStudy, slugify, studyFileName } from './study.mjs';
import { assessCsb, isValidRadius, MAX_PORTS, MAX_RADIUS_KM, MIN_RADIUS_KM, nextPortSlot, PORT_INK, portColor, summarizePorts } from './coverage.mjs';

const $ = id => document.getElementById(id);
const radius = $('radius');
const slider = $('radius-slider');
const results = $('results');
const mobileQuery = window.matchMedia('(max-width: 760px)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const MADAGASCAR = [[-25.7, 43.1], [-11.9, 50.6]];

let map, markerLayer, portRenderer, establishments = [];
let ports = [], activePortId = null, portSeq = 0;
let portSummary = { covered: 0, overlap: 0, perPort: new Map() };
let coveredCsbs = [], routeController = null, routeResults = null, origins = null;
let regionHighlights = null, districtHighlights = null, excludedHighlights = null, popupCsb = null;
let excludedDistricts = new Set(), exclusionSummary = [];
let labelAnchors = new Map(), districtLabels = new Map(), showLabels = true;
let popupOpen = false, popupClosedAt = 0;
let resultsFilter = '';
let sheet = { peek() {}, half() {} };
let selectTab = () => {};
let setBasemap = () => {};
let studyReady = false, studyDirty = false, studySavedAt = null, studyOrigin = null, dataFingerprintValue = '';

/* ------------------------------------------------------------------ helpers */
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const formatKm = value => value.toFixed(1).replace('.', ',');
const variant = () => (document.body.dataset.basemap === 'map-standard' ? 'light' : 'dark');
const activePort = () => ports.find(port => port.id === activePortId) ?? null;

function animateNumber(node, target) {
  const from = Number(node.dataset.value || 0);
  node.dataset.value = String(target);
  if (from === target) { node.textContent = target.toLocaleString('fr-FR'); return; }
  const card = node.closest('.kpi');
  if (card) { card.classList.remove('is-bump'); void card.offsetWidth; card.classList.add('is-bump'); }
  if (reducedMotion.matches) { node.textContent = target.toLocaleString('fr-FR'); return; }
  const start = performance.now();
  const duration = 700;
  const step = now => {
    if (node.dataset.value !== String(target)) return;
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 4);
    node.textContent = Math.round(from + (target - from) * eased).toLocaleString('fr-FR');
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function resetNumber(node) {
  node.dataset.value = '0';
  node.textContent = '—';
}

function toast(message, tone = '') {
  const box = element('div', `toast${tone ? ` is-${tone}` : ''}`, message);
  $('toasts').append(box);
  setTimeout(() => {
    box.classList.add('is-leaving');
    box.addEventListener('animationend', () => box.remove(), { once: true });
    setTimeout(() => box.remove(), 600);
  }, 4200);
}

/* Shift the target point so it lands in the visible part of the map (not behind the panel). */
function visibleCenter(latlng, zoom) {
  const panel = $('panel');
  const point = map.project(latlng, zoom);
  if (mobileQuery.matches) return map.unproject(point.add([0, panel.offsetHeight / 2 - 40]), zoom);
  return map.unproject(point.subtract([(panel.offsetWidth + 16) / 2, 0]), zoom);
}

function mapPadding() {
  const panel = $('panel');
  return mobileQuery.matches
    ? { paddingTopLeft: [24, 140], paddingBottomRight: [24, panel.offsetHeight + 24] }
    : { paddingTopLeft: [panel.offsetWidth + 48, 100], paddingBottomRight: [90, 60] };
}

const SVG_LOCATE = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.5v4m0 11v4M2.5 12h4m11 0h4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const SVG_DELETE = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7h14M10 11v6m4-6v6M6.5 7l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12M9.5 7V4.5h5V7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/* ------------------------------------------------------------------ exports */
function exportState() {
  return {
    establishments,
    covered: coveredCsbs,
    ports,
    portStats: portSummary.perPort,
    overlap: portSummary.overlap,
    exclusions: exclusionSummary,
    studyName: studyName(),
    routeResults,
    routeRunning: Boolean(routeController)
  };
}

function prepareReport() {
  if (!establishments.length) return;
  buildReport($('print-report'), exportState());
}

function printReport() {
  if (!ports.length) return;
  prepareReport();
  window.print();
}

function exportExcel() {
  if (!ports.length || !coveredCsbs.length) return;
  const now = new Date();
  const bytes = createXlsx(buildWorkbookSheets({ ...exportState(), now }));
  const name = `couverture-csb_${slugify(studyName())}_${localDate(now)}.xlsx`;
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME }));
  const link = element('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  const button = $('export-excel');
  button.classList.remove('is-done'); void button.offsetWidth; button.classList.add('is-done');
  toast(`Fichier Excel exporté : ${coveredCsbs.length} établissements, ${ports.length} drone port${ports.length > 1 ? 's' : ''}.`);
}

/* ------------------------------------------------------------------ results */
function emptyMessage(title, description) {
  results.replaceChildren();
  const box = element('div', 'empty-state');
  box.append(element('div', 'empty-radar'), element('strong', '', title), element('p', '', description));
  results.append(box);
}

function portBadge(reference) {
  const badge = element('span', 'csb-badge csb-port', `${reference.port.name} · ${formatKm(reference.distance)} km`);
  badge.style.setProperty('--c', portColor(reference.port));
  return badge;
}

function distanceBadges(csb) {
  const metrics = element('span', 'csb-metrics');
  const reference = csb.serving ?? csb.inRange?.[0] ?? csb.nearest;
  if (reference) metrics.append(portBadge(reference));
  if (csb.covering?.length > 1) metrics.append(element('span', 'csb-badge csb-overlap', `${csb.covering.length} ports`));
  if (routeResults && csb.covered) {
    const route = routeResults.get(csb);
    metrics.append(element('span', `csb-badge csb-route${route?.status === 'ok' ? '' : ' csb-route-unavailable'}`, routeText(route)));
  }
  return metrics;
}

function createCsbPopup(csb) {
  const popup = element('div', 'popup');
  if (ports.length) {
    const [label, className] = csb.covered ? ['Couvert', ' is-in'] : csb.excluded ? ['District exclu', ' is-excluded'] : ['Hors zone', ''];
    popup.append(element('span', `popup-status${className}`, label));
  }
  popup.append(element('strong', '', csb.name), element('div', 'popup-location', `${csb.district || 'District non déterminé'} · ${csb.region || 'Région non déterminée'}`));
  if (ports.length) {
    const text = csb.covered
      ? `Desservi par ${csb.serving.port.name}${csb.covering.length > 1 ? ` · dans le rayon de ${csb.covering.length} ports` : ''}`
      : csb.excluded
        ? `Dans le rayon de ${csb.inRange[0].port.name}, mais le district est exclu de l’étude.`
        : `Hors de tous les rayons · port le plus proche : ${csb.nearest.port.name}`;
    popup.append(element('div', 'popup-coverage', text));
    const metrics = distanceBadges(csb);
    metrics.classList.add('popup-metrics');
    popup.append(metrics);
    if (csb.district && (csb.covered || csb.excluded)) {
      const toggle = element('button', 'popup-secondary', csb.excluded ? `Réintégrer le district ${csb.district}` : `Exclure le district ${csb.district}`);
      toggle.type = 'button';
      toggle.addEventListener('click', event => {
        event.stopPropagation();
        toggleDistrict(csb.district);
      });
      popup.append(toggle);
    }
  } else {
    popup.append(element('div', 'popup-coverage', 'Placez un drone port pour afficher les distances.'));
  }
  const full = ports.length >= MAX_PORTS;
  const button = element('button', 'popup-center', full ? `Maximum de ${MAX_PORTS} drone ports atteint` : 'Ajouter un drone port ici');
  button.type = 'button';
  button.disabled = full;
  button.addEventListener('click', event => {
    event.stopPropagation();
    map.closePopup();
    addPort(L.latLng(csb.coordinates[1], csb.coordinates[0]));
  });
  popup.append(button);
  return popup;
}

function refreshPopup() {
  if (popupCsb?.marker.isPopupOpen()) popupCsb.marker.setPopupContent(createCsbPopup(popupCsb));
}

function focusCsb(csb) {
  const latlng = L.latLng(csb.coordinates[1], csb.coordinates[0]);
  const zoom = Math.max(map.getZoom(), 11);
  if (mobileQuery.matches) sheet.peek();
  map.once('moveend', () => csb.marker.openPopup());
  map.flyTo(visibleCenter(latlng, zoom), zoom, { duration: reducedMotion.matches ? 0 : 1.1 });
}

function hoverCsb(csb, on) {
  const base = csbStyle(csb);
  csb.marker.setStyle(on
    ? { ...base, radius: base.radius + 3, weight: 3, color: variant() === 'light' ? '#111827' : '#ffffff' }
    : base);
  if (on) csb.marker.bringToFront();
}

function updateKpis(covered) {
  if (!ports.length) {
    for (const id of ['csb-count', 'district-count', 'region-count']) resetNumber($(id));
  } else {
    animateNumber($('csb-count'), covered.length);
    animateNumber($('district-count'), new Set(covered.filter(c => c.district).map(c => `${c.region || ''}\u0000${c.district}`)).size);
    animateNumber($('region-count'), new Set(covered.filter(c => c.region).map(c => c.region)).size);
  }
  const pct = establishments.length ? covered.length / establishments.length : 0;
  $('coverage-ring').style.strokeDashoffset = String(119.38 * (1 - pct));
  $('coverage-pct').textContent = `${pct > 0 && pct < 0.01 ? '<1' : Math.round(pct * 100)}%`;
  const badge = $('results-badge');
  if (badge.textContent !== String(covered.length)) {
    badge.textContent = String(covered.length);
    badge.classList.toggle('has-items', covered.length > 0);
    badge.classList.remove('is-bump'); void badge.offsetWidth; badge.classList.add('is-bump');
  }
  $('export-excel').disabled = !covered.length;
  const see = $('see-results');
  see.hidden = !covered.length;
  see.firstChild.textContent = `Voir les ${covered.length.toLocaleString('fr-FR')} établissements couverts `;
}

function renderResults(covered) {
  const openDistricts = new Set([...results.querySelectorAll('.district[open]')].map(node => node.dataset.key));
  updateKpis(covered);
  results.replaceChildren();
  if (!ports.length) {
    emptyMessage('Votre analyse apparaîtra ici', 'Placez un drone port sur la carte pour découvrir les CSB couverts.');
    refreshPopup();
    return;
  }
  if (!covered.length) {
    emptyMessage('Aucun CSB couvert', excludedDistricts.size ? 'Tous les CSB dans les rayons appartiennent à des districts exclus.' : 'Déplacez les drone ports ou augmentez leur rayon.');
    appendExcludedSection();
    refreshPopup();
    return;
  }
  const normalize = text => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const query = normalize(resultsFilter).trim();
  const matches = text => !query || normalize(text).includes(query);
  const regions = new Map();
  for (const csb of covered) {
    const region = csb.region || 'Région non déterminée';
    const district = csb.district || 'District non déterminé';
    if (!matches(`${csb.name} ${district} ${region} ${csb.covering.map(c => c.port.name).join(' ')}`)) continue;
    if (!regions.has(region)) regions.set(region, new Map());
    const regionDistricts = regions.get(region);
    if (!regionDistricts.has(district)) regionDistricts.set(district, []);
    regionDistricts.get(district).push(csb);
  }
  if (!regions.size) {
    results.append(element('p', 'no-match', `Aucun établissement couvert ne correspond à « ${resultsFilter.trim()} ».`));
    appendExcludedSection();
    refreshPopup();
    return;
  }
  const alphabetical = (a, b) => a.localeCompare(b, 'fr');
  const maxRegion = Math.max(...[...regions.values()].map(d => [...d.values()].reduce((s, l) => s + l.length, 0)));
  let index = 0;
  for (const [region, regionDistricts] of [...regions].sort((a, b) => alphabetical(a[0], b[0]))) {
    const regionBlock = element('section', 'region-block');
    regionBlock.style.setProperty('--i', String(Math.min(index++, 12)));
    const regionTotal = [...regionDistricts.values()].reduce((sum, list) => sum + list.length, 0);
    const regionHeading = element('div', 'region-heading');
    const row = element('div', 'region-row');
    row.append(element('span', 'region-name', region), element('span', 'region-count', `${regionTotal} CSB`));
    const bar = element('div', 'region-bar');
    const fill = element('span');
    fill.style.setProperty('--w', `${Math.max(4, (regionTotal / maxRegion) * 100)}%`);
    bar.append(fill);
    regionHeading.append(row, bar);
    regionBlock.append(regionHeading);
    for (const [district, csbs] of [...regionDistricts].sort((a, b) => alphabetical(a[0], b[0]))) {
      const details = element('details', 'district');
      details.dataset.key = JSON.stringify([region, district]);
      details.open = Boolean(query) || openDistricts.has(details.dataset.key);
      const summary = element('summary', 'district-summary');
      summary.append(element('span', 'district-name', district), element('span', 'district-total', `${csbs.length} CSB`));
      if (csbs[0].district) {
        const exclude = element('button', 'district-exclude', 'Exclure');
        exclude.type = 'button';
        exclude.title = 'Exclure ce district de l’étude';
        exclude.setAttribute('aria-label', `Exclure le district ${district} de l’étude`);
        exclude.addEventListener('click', event => {
          event.preventDefault(); // do not toggle the <details>
          toggleDistrict(csbs[0].district);
        });
        summary.append(exclude);
      }
      details.append(summary);
      const districtRouteResults = routeResults && csbs.map(csb => routeResults.get(csb)).filter(Boolean);
      if (districtRouteResults?.length) {
        const origin = districtRouteResults.find(result => result.origin)?.origin;
        const completed = districtRouteResults.filter(result => result.status === 'ok').length;
        const originLabel = origin ? `${origin.name}${origin.outsideBoundary ? ' (hors limite du district, à vérifier)' : ''}` : '';
        details.append(element('p', 'route-origin', origin
          ? `Départ : ${originLabel} · ${completed}/${csbs.length} trajets calculés`
          : 'Chef-lieu non identifié : calcul routier indisponible.'));
      }
      const list = element('ul', 'csb-list');
      for (const csb of csbs.sort((a, b) => alphabetical(a.name, b.name))) {
        const item = element('li');
        const button = element('button', 'csb-item');
        button.type = 'button';
        button.setAttribute('aria-label', `${csb.name}, afficher sur la carte`);
        const go = element('span', 'csb-go', '↗');
        go.setAttribute('aria-hidden', 'true');
        button.append(element('span', 'csb-name', csb.name), go, distanceBadges(csb));
        button.addEventListener('click', () => focusCsb(csb));
        button.addEventListener('mouseenter', () => hoverCsb(csb, true));
        button.addEventListener('mouseleave', () => hoverCsb(csb, false));
        button.addEventListener('focus', () => hoverCsb(csb, true));
        button.addEventListener('blur', () => hoverCsb(csb, false));
        item.append(button);
        list.append(item);
      }
      details.append(list);
      regionBlock.append(details);
    }
    results.append(regionBlock);
  }
  appendExcludedSection();
  refreshPopup();
}

function appendExcludedSection() {
  if (!exclusionSummary.length) return;
  const section = element('section', 'excluded-block');
  const heading = element('div', 'excluded-heading');
  heading.append(element('span', '', 'Districts exclus de l’étude'), element('span', '', String(exclusionSummary.length)));
  section.append(heading);
  const list = element('ul', 'excluded-list');
  for (const { district, region, count } of exclusionSummary) {
    const item = element('li');
    const text = element('div', 'excluded-text');
    text.append(element('strong', '', district), element('span', '', `${region || 'Région non déterminée'} · ${count ? `${count} CSB retirés` : 'aucun CSB dans les rayons'}`));
    const restore = element('button', 'district-restore', 'Réintégrer');
    restore.type = 'button';
    restore.setAttribute('aria-label', `Réintégrer le district ${district}`);
    restore.addEventListener('click', () => toggleDistrict(district));
    item.append(text, restore);
    list.append(item);
  }
  section.append(list);
  results.append(section);
}

/* ------------------------------------------------------------------ routes */
function setRouteBusy(busy) {
  $('route-calculate').classList.toggle('is-busy', busy);
  $('route-progress').hidden = !busy;
  if (!busy) $('route-progress-bar').style.width = '0';
}

function clearRoutes(message) {
  if (routeController) routeController.abort();
  routeController = null;
  routeResults = null;
  setRouteBusy(false);
  $('route-summary').hidden = true;
  $('route-summary').replaceChildren();
  $('route-status').textContent = message;
  $('route-calculate').disabled = !coveredCsbs.length;
}

function showRouteSummary() {
  const values = [...routeResults.values()];
  const count = status => values.filter(result => result.status === status).length;
  const successful = values.filter(result => result.status === 'ok');
  const box = $('route-summary');
  box.replaceChildren();

  const kpis = element('div', 'route-kpis');
  const done = element('div', 'route-kpi');
  const doneValue = element('strong', '', String(successful.length));
  doneValue.append(element('small', '', ` / ${coveredCsbs.length}`));
  done.append(doneValue, element('span', '', 'trajets calculés'));
  const mean = element('div', 'route-kpi');
  if (successful.length) {
    const meanDistance = successful.reduce((total, result) => total + result.distance, 0) / successful.length / 1000;
    const meanValue = element('strong', '', formatKm(meanDistance));
    meanValue.append(element('small', '', ' km'));
    mean.append(meanValue, element('span', '', 'distance moyenne des trajets calculés'));
  } else {
    mean.append(element('strong', '', '—'), element('span', '', 'distance moyenne'));
  }
  kpis.append(done, mean);

  const issues = element('ul', 'route-issues');
  for (const [value, label] of [
    [count('missing_origin'), 'Sans chef-lieu identifié'],
    [count('no_origin_road'), 'CSB avec départ non raccordé (1 km)'],
    [count('no_destination_road'), 'CSB non raccordés au réseau (1 km)'],
    [count('no_route'), 'Trajets introuvables'],
    [coveredCsbs.length - values.length, 'Non calculés']
  ]) {
    const li = element('li', value ? '' : 'is-zero');
    li.append(element('span', '', label), element('b', '', String(value)));
    issues.append(li);
  }
  box.append(kpis, issues, element('p', 'route-foot', 'Origine : chef-lieu de chaque district.'));
  const outsideCount = values.filter(result => result.origin?.outsideBoundary).length;
  if (outsideCount) box.append(element('p', 'route-warn', `${outsideCount} CSB associés à un chef-lieu hors de la limite du district : coordonnées ou limites à vérifier.`));
  box.hidden = false;
}

async function runRoadAnalysis() {
  if (!coveredCsbs.length || routeController) return;
  const current = new AbortController();
  routeController = current;
  routeResults = new Map();
  $('route-calculate').disabled = true;
  setRouteBusy(true);
  $('route-summary').hidden = true;
  $('route-status').textContent = 'Préparation du calcul local…';
  renderResults(coveredCsbs);
  let failed = false;
  try {
    if (!origins) {
      const response = await fetch('data/chefs-lieux-districts-fournis.geojson', { signal: current.signal });
      if (!response.ok) throw new Error(`Chargement des chefs-lieux impossible (${response.status}).`);
      const parsed = parseOrigins(await response.json());
      $('route-status').textContent = 'Chargement des limites détaillées des districts…';
      const districts = await loadFullDistricts();
      if (routeController !== current) return;
      origins = alignDistrictOrigins(parsed, districts);
    }
    await calculateRoutes(coveredCsbs, origins, {
      signal: current.signal,
      onResult(csb, result) {
        if (routeController !== current) return;
        routeResults.set(csb, result);
        $('route-status').textContent = `Calcul local en cours : ${routeResults.size} / ${coveredCsbs.length} CSB traités.`;
        $('route-progress-bar').style.width = `${(routeResults.size / coveredCsbs.length) * 100}%`;
        if (popupCsb === csb) refreshPopup();
      }
    });
    if (routeController !== current) return;
    $('route-status').textContent = 'Calcul terminé. Les trajets introuvables ne prouvent pas une impossibilité d’accès.';
  } catch (error) {
    if (routeController !== current) return;
    failed = true;
    console.error(error);
    $('route-status').textContent = `Calcul interrompu : ${error.message} Vérifiez les données et le moteur OSRM local, puis réessayez.`;
  } finally {
    if (routeController === current) {
      routeController = null;
      $('route-calculate').disabled = false;
      setRouteBusy(false);
      showRouteSummary();
      renderResults(coveredCsbs);
      toast(failed ? 'Calcul routier interrompu — vérifiez le moteur OSRM local.' : 'Trajets routiers calculés.', failed ? 'warn' : '');
    }
  }
}

/* ------------------------------------------------------------------ radius */
function validRadius() {
  const km = Number(radius.value);
  if (!radius.value || !isValidRadius(km)) {
    radius.setCustomValidity(`Indiquez un rayon entre ${MIN_RADIUS_KM} et ${MAX_RADIUS_KM} km.`);
    radius.reportValidity();
    return false;
  }
  radius.setCustomValidity('');
  return true;
}

function syncRadiusUi() {
  const km = Number(radius.value);
  if (!Number.isFinite(km)) return;
  slider.value = String(km);
  slider.style.setProperty('--pct', `${((Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, km)) - MIN_RADIUS_KM) / (MAX_RADIUS_KM - MIN_RADIUS_KM)) * 100}%`);
  for (const button of document.querySelectorAll('.presets button')) button.classList.toggle('is-active', Number(button.dataset.km) === km);
}

/* Applies the radius field to the selected port (or keeps it as the default for the next port). */
function applyRadius({ light = false } = {}) {
  syncRadiusUi();
  if (!validRadius()) return;
  const port = activePort();
  if (!port) return;
  const km = Number(radius.value);
  if (port.radiusKm === km) return;
  port.radiusKm = km;
  port.layers.ring.setRadius(km * 1000);
  port.layers.fill.setRadius(km * 1000);
  updateRadar(port);
  recompute({ light });
}

/* Slider: at most one coverage update per frame, list rebuilt when the thumb is released. */
let sliderFrame = null;
function onSliderInput() {
  radius.value = slider.value;
  syncRadiusUi();
  if (sliderFrame) return;
  sliderFrame = requestAnimationFrame(() => {
    sliderFrame = null;
    applyRadius({ light: true });
  });
}

function applyRadiusToAll() {
  if (!validRadius()) return;
  const km = Number(radius.value);
  for (const port of ports) {
    port.radiusKm = km;
    port.layers.ring.setRadius(km * 1000);
    port.layers.fill.setRadius(km * 1000);
    updateRadar(port);
  }
  recompute();
  toast(`Rayon de ${km} km appliqué aux ${ports.length} drone ports.`);
}

/* ------------------------------------------------------------------ drone ports */
function updateRadar(port) {
  const node = port.layers.radar.getElement();
  if (!node) return;
  const [lon, lat] = port.coordinates;
  const r = map.latLngToLayerPoint([lat, lon]).distanceTo(map.latLngToLayerPoint([lat + port.radiusKm / 111.32, lon]));
  const d = Math.round(r * 2);
  node.classList.toggle('is-hidden', d > 2400 || d < 24);
  node.style.width = `${d}px`;
  node.style.height = `${d}px`;
  node.style.marginLeft = `${-d / 2}px`;
  node.style.marginTop = `${-d / 2}px`;
}

function stylePort(port) {
  const color = portColor(port, variant());
  const ink = PORT_INK[variant()];
  const active = port.id === activePortId;
  const { ring, fill, radar, marker } = port.layers;
  ring.setStyle({ color, weight: active ? 2.6 : 1.6, opacity: active ? 0.95 : 0.75 });
  fill.setStyle({ fillColor: color, fillOpacity: active ? 0.09 : 0.05 });
  ring.getElement()?.style.setProperty('--c', color);
  for (const node of [radar.getElement(), marker.getElement()]) {
    if (!node) continue;
    node.style.setProperty('--c', color);
    node.style.setProperty('--ci', ink);
    node.classList.toggle('is-active', active);
  }
  marker.setZIndexOffset(active ? 2000 : 1000);
}

function createPortLayers(port) {
  const [lon, lat] = port.coordinates;
  const latlng = L.latLng(lat, lon);
  const zone = { pane: 'port-zones', renderer: portRenderer, interactive: false };
  const fill = L.circle(latlng, { ...zone, radius: port.radiusKm * 1000, stroke: false, fillOpacity: 0.07, className: 'coverage-fill' }).addTo(map);
  const ring = L.circle(latlng, { ...zone, radius: port.radiusKm * 1000, weight: 2, opacity: 0.95, dashArray: '10 4', fill: false, className: 'coverage-circle' }).addTo(map);
  const radar = L.marker(latlng, { interactive: false, keyboard: false, pane: 'radar', icon: L.divIcon({ className: 'radar', html: '<div class="radar-sweep"></div>', iconSize: [0, 0] }) }).addTo(map);
  const marker = L.marker(latlng, {
    draggable: true, autoPan: true, zIndexOffset: 1000, title: port.name, alt: port.name,
    icon: L.divIcon({ className: 'port-marker', html: `<span class="port-core">${port.slot + 1}</span>`, iconSize: [44, 44], iconAnchor: [22, 22] })
  }).addTo(map);
  marker.on('click', () => setActivePort(port.id));
  marker.on('dragstart', () => {
    setActivePort(port.id);
    radar.getElement()?.classList.add('is-hidden');
  });
  marker.on('drag', event => {
    const position = event.target.getLatLng();
    ring.setLatLng(position);
    fill.setLatLng(position);
    radar.setLatLng(position);
  });
  marker.on('dragend', event => {
    const position = event.target.getLatLng();
    port.coordinates = [position.lng, position.lat];
    radar.setLatLng(position);
    updateRadar(port);
    recompute();
  });
  return { fill, ring, radar, marker };
}

function createPortCard(port) {
  const root = element('div', 'port-card');
  root.setAttribute('role', 'listitem');
  const badge = element('span', 'port-badge', String(port.slot + 1));
  badge.setAttribute('aria-hidden', 'true');
  const main = element('div', 'port-main');
  const name = element('input', 'port-name');
  name.value = port.name;
  name.maxLength = 40;
  name.setAttribute('aria-label', `Nom du drone port ${port.slot + 1}`);
  const meta = element('span', 'port-meta');
  main.append(name, meta);
  const stat = element('div', 'port-stat');
  const statValue = element('strong');
  const statLabel = element('span');
  stat.append(statValue, statLabel);
  const actions = element('div', 'port-actions');
  const locate = element('button', 'icon-btn');
  locate.type = 'button';
  locate.innerHTML = SVG_LOCATE;
  const remove = element('button', 'icon-btn is-danger');
  remove.type = 'button';
  remove.innerHTML = SVG_DELETE;
  actions.append(locate, remove);
  root.append(badge, main, stat, actions);

  let renameTimer = null;
  name.addEventListener('focus', () => setActivePort(port.id));
  name.addEventListener('input', () => {
    port.name = name.value.trim() || `Drone port ${port.slot + 1}`;
    port.layers.marker.getElement()?.setAttribute('title', port.name);
    updatePortCard(port);
    clearTimeout(renameTimer);
    renameTimer = setTimeout(() => { renderResults(coveredCsbs); updateZoneControls(); }, 300);
    markDirty();
  });
  name.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === 'Escape') name.blur(); });
  name.addEventListener('blur', () => { if (!name.value.trim()) name.value = port.name; });
  locate.addEventListener('click', () => {
    setActivePort(port.id);
    if (mobileQuery.matches) sheet.peek();
    map.flyToBounds(port.layers.ring.getBounds(), { ...mapPadding(), duration: reducedMotion.matches ? 0 : 1 });
  });
  remove.addEventListener('click', () => deletePort(port));
  root.addEventListener('click', event => {
    if (!event.target.closest('button, input')) setActivePort(port.id);
  });
  return { root, name, meta, statValue, statLabel, locate, remove };
}

function updatePortCard(port) {
  const card = port.card;
  const stats = portSummary.perPort.get(port.id) ?? { covered: 0, exclusive: 0, served: 0 };
  card.root.style.setProperty('--c', portColor(port));
  card.root.style.setProperty('--ci', PORT_INK.dark);
  card.root.classList.toggle('is-active', port.id === activePortId);
  card.root.title = `${stats.covered} CSB dans le rayon · ${stats.served} desservis par ce port · ${stats.exclusive} couverts uniquement par ce port`;
  card.meta.textContent = `${port.coordinates[1].toFixed(4)}°, ${port.coordinates[0].toFixed(4)}° · ${port.radiusKm} km`;
  card.statValue.textContent = stats.covered.toLocaleString('fr-FR');
  card.statLabel.textContent = ports.length > 1 ? `${stats.exclusive} exclusifs` : 'CSB';
  card.locate.setAttribute('aria-label', `Centrer la carte sur ${port.name}`);
  card.locate.title = 'Centrer la carte sur ce port';
  card.remove.setAttribute('aria-label', `Supprimer ${port.name}`);
  card.remove.title = 'Supprimer ce port';
}

function setActivePort(id) {
  const changed = activePortId !== id;
  activePortId = id;
  const port = activePort();
  if (port) {
    radius.value = String(port.radiusKm);
    syncRadiusUi();
  }
  for (const other of ports) { stylePort(other); updatePortCard(other); }
  updateZoneControls();
  if (changed && port && mobileQuery.matches) sheet.half();
}

function ripple(latlng, color) {
  if (reducedMotion.matches) return;
  const marker = L.marker(latlng, {
    interactive: false, keyboard: false, pane: 'fx',
    icon: L.divIcon({ className: 'click-ripple', html: '', iconSize: [60, 60], iconAnchor: [30, 30] })
  }).addTo(map);
  marker.getElement()?.style.setProperty('--c', color);
  setTimeout(() => map.removeLayer(marker), 1100);
}

function addPort(latlng) {
  if (!validRadius()) return;
  const slot = nextPortSlot(ports);
  if (slot < 0) {
    toast(`Maximum de ${MAX_PORTS} drone ports atteint. Supprimez un port ou glissez-en un pour le déplacer.`, 'warn');
    return;
  }
  const port = createPort({ slot, name: `Drone port ${slot + 1}`, coordinates: [latlng.lng, latlng.lat], radiusKm: Number(radius.value) });
  ripple(latlng, portColor(port, variant()));
  activePortId = port.id;
  recompute();
  setActivePort(port.id);
  if (ports.length === 1 && mobileQuery.matches) sheet.half();
}

/* Creates a port (layers + card) without recomputing coverage; used for clicks and study files. */
function createPort({ slot, name, coordinates, radiusKm }) {
  const port = { id: `port-${++portSeq}`, slot, name, coordinates, radiusKm };
  port.layers = createPortLayers(port);
  port.card = createPortCard(port);
  ports.push(port);
  ports.sort((a, b) => a.slot - b.slot);
  const nextCard = ports.slice(ports.indexOf(port) + 1).find(other => other.card)?.card.root;
  $('ports').insertBefore(port.card.root, nextCard ?? null);
  updateRadar(port);
  return port;
}

function removeAllPorts() {
  for (const port of ports) {
    for (const layer of Object.values(port.layers)) map.removeLayer(layer);
    port.card.root.remove();
  }
  ports = [];
  activePortId = null;
}

function deletePort(port) {
  for (const layer of Object.values(port.layers)) map.removeLayer(layer);
  port.card.root.remove();
  ports = ports.filter(other => other !== port);
  if (activePortId === port.id) activePortId = ports.at(-1)?.id ?? null;
  recompute();
  setActivePort(activePortId);
  toast(`${port.name} supprimé.`);
}

function resetAll() {
  removeAllPorts();
  excludedDistricts = new Set();
  map.closePopup();
  recompute();
  selectTab('tab-zone');
}

/* ------------------------------------------------------------------ district exclusion */
function toggleDistrict(name, { silent = false } = {}) {
  if (!name) return;
  const excluding = !excludedDistricts.has(name);
  if (excluding) excludedDistricts.add(name);
  else excludedDistricts.delete(name);
  map.closePopup();
  recompute();
  if (silent) return;
  const removed = exclusionSummary.find(entry => entry.district === name)?.count ?? 0;
  toast(excluding
    ? `District ${name} exclu de l’étude${removed ? ` · ${removed} CSB retirés` : ''}.`
    : `District ${name} réintégré dans l’étude.`);
}

/* Excluded districts with the number of CSB the exclusion removes (CSB that would otherwise be covered). */
function summarizeExclusions() {
  const counts = new Map([...excludedDistricts].map(name => [name, { district: name, region: null, count: 0 }]));
  for (const csb of establishments) {
    if (!csb.excluded) continue;
    const entry = counts.get(csb.district);
    entry.count++;
    entry.region ??= csb.region;
  }
  return [...counts.values()].sort((a, b) => a.district.localeCompare(b.district, 'fr'));
}

function renderExclusions() {
  const box = $('exclusions');
  box.hidden = !excludedDistricts.size;
  const chips = $('exclusion-chips');
  chips.replaceChildren();
  for (const { district, count } of exclusionSummary) {
    const chip = element('button', 'chip');
    chip.type = 'button';
    chip.title = 'Réintégrer ce district dans l’étude';
    chip.setAttribute('aria-label', `Réintégrer le district ${district}`);
    chip.append(element('span', '', district), element('small', '', count ? `−${count} CSB` : 'hors rayon'), element('b', '', '×'));
    chip.addEventListener('click', () => toggleDistrict(district));
    chips.append(chip);
  }
  const removed = exclusionSummary.reduce((sum, entry) => sum + entry.count, 0);
  $('exclusion-count').textContent = `${excludedDistricts.size} · ${removed} CSB retirés`;
}

/* ------------------------------------------------------------------ district labels */
function layoutLabels() {
  // Greedy collision avoidance: biggest districts first, hide labels that would overlap.
  const placed = [];
  const entries = [...districtLabels.values()].sort((a, b) => b.priority - a.priority);
  for (const entry of entries) {
    const node = entry.marker.getElement();
    if (!node) continue;
    node.classList.remove('is-collapsed');
    if (!showLabels) { node.classList.add('is-collapsed'); continue; }
    const box = node.firstElementChild.getBoundingClientRect();
    const overlaps = placed.some(other => box.left < other.right + 4 && box.right > other.left - 4 && box.top < other.bottom + 2 && box.bottom > other.top - 2);
    if (overlaps) node.classList.add('is-collapsed');
    else placed.push(box);
  }
}

function updateDistrictLabels() {
  if (!labelAnchors.size) return;
  const stats = new Map();
  for (const csb of establishments) {
    if (!csb.district || !(csb.covered || csb.excluded)) continue;
    const entry = stats.get(csb.district) ?? { covered: 0, excluded: 0 };
    if (csb.covered) entry.covered++;
    else entry.excluded++;
    stats.set(csb.district, entry);
  }
  for (const [name, entry] of districtLabels) {
    if (stats.has(name)) continue;
    map.removeLayer(entry.marker);
    districtLabels.delete(name);
  }
  for (const [name, { covered, excluded }] of stats) {
    const anchor = labelAnchors.get(name);
    if (!anchor) continue;
    const isExcluded = excludedDistricts.has(name);
    let entry = districtLabels.get(name);
    if (!entry) {
      const marker = L.marker([anchor[1], anchor[0]], {
        pane: 'labels', keyboard: true, riseOnHover: true,
        icon: L.divIcon({ className: 'district-label', html: '<span class="district-label-inner"><b></b><small></small></span>', iconSize: [0, 0] })
      }).addTo(map);
      marker.on('click', () => toggleDistrict(name));
      entry = { marker };
      districtLabels.set(name, entry);
    }
    entry.priority = covered + excluded + (isExcluded ? 1000 : 0);
    const node = entry.marker.getElement();
    if (!node) continue;
    node.classList.toggle('is-excluded', isExcluded);
    node.querySelector('b').textContent = name;
    node.querySelector('small').textContent = isExcluded ? `exclu · ${excluded} CSB` : `${covered} CSB`;
    const action = isExcluded ? 'réintégrer' : 'exclure';
    node.title = `${name} — cliquer pour ${action} ce district`;
    node.setAttribute('aria-label', `District ${name}, ${isExcluded ? 'exclu' : `${covered} CSB couverts`}. Activer pour ${action}.`);
    node.setAttribute('role', 'button');
  }
  layoutLabels();
}

function updateZoneControls() {
  const count = ports.length;
  const port = activePort();
  $('port-count').textContent = `${count} / ${MAX_PORTS}`;
  $('ports-empty').hidden = count > 0;
  $('ports-help').hidden = count === 0;
  $('radius-target').textContent = port ? port.name : 'prochain port';
  $('radius-all').hidden = count < 2;
  $('reset').disabled = !count;
  $('fit').disabled = !count;
  $('print-report-button').disabled = !count;
  const overlap = $('overlap-note');
  overlap.hidden = count < 2;
  if (count >= 2) {
    overlap.replaceChildren(element('b', '', String(portSummary.overlap)), document.createTextNode(` CSB dans le rayon de plusieurs ports · ${portSummary.covered} CSB couverts au total.`));
  }
  const hint = $('map-hint');
  if (count) hideHint();
  else hint.hidden = false;
}

function hideHint() {
  const hint = $('map-hint');
  if (hint.hidden || hint.classList.contains('is-leaving')) return;
  hint.classList.add('is-leaving');
  setTimeout(() => { hint.hidden = true; hint.classList.remove('is-leaving'); }, 480);
}

/* ------------------------------------------------------------------ coverage */
/* CSB dots are drawn on a Canvas renderer (2 011 SVG nodes made every zoom stutter), so their look
   is fully driven from JS: one style per state and basemap variant. */
const CSB_STYLES = {
  dark: {
    off: { radius: 3.4, color: '#0b1220', weight: 1, fillColor: '#6f86a8', fillOpacity: 0.85 },
    excluded: { radius: 4, color: '#0b1220', weight: 1, fillColor: '#475569', fillOpacity: 0.9 }
  },
  light: {
    off: { radius: 3.4, color: '#ffffff', weight: 1, fillColor: '#334155', fillOpacity: 0.85 },
    excluded: { radius: 4, color: '#64748b', weight: 1, fillColor: '#cbd5e1', fillOpacity: 0.95 }
  }
};
const defaultStyle = CSB_STYLES.dark.off;

function csbStyle(csb) {
  const mode = variant();
  if (csb.covered) return { radius: 5, color: '#ffffff', weight: mode === 'light' ? 1.5 : 1.3, fillColor: portColor(csb.serving.port, mode), fillOpacity: 1 };
  return CSB_STYLES[mode][csb.excluded ? 'excluded' : 'off'];
}

function styleCsb(csb, force = false) {
  const state = csb.covered ? `port${csb.serving.port.slot}` : csb.excluded ? 'excluded' : 'off';
  const key = `${state}|${variant()}`;
  if (!force && csb.styleKey === key) return;
  const wasCovered = csb.styleKey?.startsWith('port');
  csb.styleKey = key;
  csb.marker.setStyle(csbStyle(csb));
  if (csb.covered && !wasCovered) csb.marker.bringToFront();
}

/* Coverage only: assessment, dot colours and per-port statistics (cheap enough for every slider step). */
function computeCoverage() {
  const assessments = [];
  const covered = [];
  for (const csb of establishments) {
    const assessment = assessCsb(csb, ports, excludedDistricts);
    csb.serving = assessment.serving;
    csb.covering = assessment.covering;
    csb.inRange = assessment.inRange;
    csb.excluded = assessment.excluded;
    csb.nearest = assessment.nearest;
    csb.covered = Boolean(assessment.serving);
    csb.distance = (assessment.serving ?? assessment.inRange[0] ?? assessment.nearest)?.distance ?? null;
    styleCsb(csb);
    assessments.push(assessment);
    if (csb.covered) covered.push(csb);
  }
  portSummary = summarizePorts(assessments, ports);
  coveredCsbs = covered;
  exclusionSummary = summarizeExclusions();
  clearRoutes(!ports.length ? 'Placez au moins un drone port.' : covered.length ? 'Prêt à calculer les trajets routiers localement.' : 'Aucun CSB couvert à analyser.');
}

let fullRenderTimer = null;

/**
 * Recomputes coverage and refreshes the UI.
 * `light` (used while dragging the radius slider) only updates the map, KPIs and port cards;
 * the heavier results list, district highlights and labels follow once the slider settles.
 */
function recompute({ light = false } = {}) {
  computeCoverage();
  clearTimeout(fullRenderTimer);
  if (light) {
    updateKpis(coveredCsbs);
    for (const port of ports) updatePortCard(port);
    updateZoneControls();
    markDirty();
    fullRenderTimer = setTimeout(renderAll, 220);
    return;
  }
  renderAll();
}

function renderAll() {
  clearTimeout(fullRenderTimer);
  renderExclusions();
  applyHighlights();
  for (const port of ports) updatePortCard(port);
  updateZoneControls();
  renderResults(coveredCsbs);
  markDirty();
}

/* ------------------------------------------------------------------ study files */
const isEmptyStudy = () => !ports.length && !excludedDistricts.size;
const studyName = () => $('study-name').value.trim() || DEFAULT_STUDY_NAME;

function markDirty() {
  if (!studyReady) return;
  const blank = isEmptyStudy() && !$('study-name').value.trim();
  studyDirty = !blank;
  if (blank) { studySavedAt = null; studyOrigin = null; } // emptied study = new study
  updateStudyStatus();
}

function updateStudyStatus() {
  const status = $('study-status');
  const time = date => date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  let text = 'Non enregistrée';
  let state = '';
  if (studyDirty && studySavedAt) { text = 'Modifications non enregistrées'; state = 'is-dirty'; }
  else if (studyDirty) { text = 'Non enregistrée'; state = 'is-dirty'; }
  else if (studySavedAt) { text = `${studyOrigin === 'open' ? 'Ouverte' : 'Enregistrée'} · ${time(studySavedAt)}`; state = 'is-saved'; }
  status.textContent = text;
  status.className = `study-status ${state}`;
  document.body.classList.toggle('is-dirty', studyDirty);
  $('study-save').disabled = isEmptyStudy();
}

function currentView() {
  const center = map.getCenter();
  return { center: [center.lat, center.lng], zoom: map.getZoom() };
}

function saveStudy() {
  if (isEmptyStudy()) return;
  const now = new Date();
  const study = serializeStudy({
    name: studyName(),
    ports,
    excludedDistricts,
    basemap: document.body.dataset.basemap,
    nextRadiusKm: Number(radius.value),
    showLabels,
    view: currentView(),
    fingerprint: dataFingerprintValue,
    summary: {
      coveredCsb: coveredCsbs.length,
      analysedCsb: establishments.length,
      districts: new Set(coveredCsbs.filter(c => c.district).map(c => `${c.region || ''}\u0000${c.district}`)).size,
      regions: new Set(coveredCsbs.filter(c => c.region).map(c => c.region)).size,
      overlap: portSummary.overlap,
      excludedCsb: exclusionSummary.reduce((sum, entry) => sum + entry.count, 0)
    },
    savedAt: now
  });
  const url = URL.createObjectURL(new Blob([JSON.stringify(study, null, 2)], { type: 'application/json' }));
  const link = element('a');
  link.href = url;
  link.download = studyFileName(study.name, now);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  studyDirty = false;
  studySavedAt = now;
  studyOrigin = 'save';
  updateStudyStatus();
  const button = $('study-save');
  button.classList.remove('is-saved'); void button.offsetWidth; button.classList.add('is-saved');
  toast(`Étude « ${study.name} » enregistrée dans ${link.download}.`);
}

/* Resolves to 'save', 'discard' or 'cancel'. */
function confirmReplace(fileName) {
  const dialog = $('confirm-dialog');
  $('confirm-text').textContent = `L’étude « ${studyName()} » contient des modifications non enregistrées. Ouvrir « ${fileName} » la remplacera.`;
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue || 'cancel'), { once: true });
    dialog.returnValue = 'cancel';
    dialog.showModal();
  });
}

async function openStudyFile(file) {
  if (!file) return;
  if (file.size > MAX_STUDY_BYTES) {
    toast('Ce fichier est trop volumineux pour être une étude (1 Mo maximum).', 'warn');
    return;
  }
  let study;
  try {
    study = parseStudy(await file.text());
  } catch (error) {
    toast(`Impossible d’ouvrir « ${file.name} » : ${error.message}`, 'warn');
    return;
  }
  if (studyDirty && !isEmptyStudy()) {
    const choice = await confirmReplace(file.name);
    if (choice === 'cancel') return;
    if (choice === 'save') saveStudy();
  }
  applyStudy(study, file.name);
}

function applyStudy(study, fileName) {
  studyReady = false; // no dirty tracking while restoring
  map.closePopup();
  clearRoutes('');
  removeAllPorts();
  const known = new Set(establishments.map(csb => csb.district).filter(Boolean));
  const unknown = study.excludedDistricts.filter(name => !known.has(name));
  excludedDistricts = new Set(study.excludedDistricts.filter(name => known.has(name)));
  setBasemap(study.basemap);
  showLabels = study.showLabels;
  $('toggle-labels').checked = showLabels;
  $('study-name').value = study.name === DEFAULT_STUDY_NAME ? '' : study.name;
  for (const spec of study.ports) createPort(spec);
  activePortId = ports[0]?.id ?? null;
  if (study.nextRadiusKm && !ports.length) radius.value = String(study.nextRadiusKm);
  recompute();
  setActivePort(activePortId);
  if (study.view) map.setView([study.view.center[0], study.view.center[1]], study.view.zoom, { animate: false });
  else if (ports.length) map.fitBounds(ports.reduce((all, port) => all.extend(port.layers.ring.getBounds()), L.latLngBounds(ports[0].layers.ring.getBounds())), mapPadding());
  for (const port of ports) updateRadar(port);
  layoutLabels();
  resultsFilter = '';
  $('results-filter').value = '';
  selectTab('tab-zone');
  studyReady = true;
  studyDirty = false;
  studySavedAt = study.savedAt ?? new Date();
  studyOrigin = 'open';
  updateStudyStatus();

  const saved = study.savedAt ? ` (enregistrée le ${study.savedAt.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })})` : '';
  toast(`Étude « ${study.name} » ouverte${saved} : ${ports.length} drone port${ports.length > 1 ? 's' : ''}, ${coveredCsbs.length} CSB couverts.`);
  if (study.data && dataFingerprintValue && study.data !== dataFingerprintValue) {
    toast('Les données des CSB ou des limites ont changé depuis l’enregistrement : les résultats peuvent différer de ceux de l’étude d’origine.', 'warn');
  } else if (Number.isInteger(study.summary?.coveredCsb) && study.summary.coveredCsb !== coveredCsbs.length) {
    toast(`Attention : l’étude indiquait ${study.summary.coveredCsb} CSB couverts, le calcul actuel en trouve ${coveredCsbs.length}.`, 'warn');
  }
  if (unknown.length) toast(`District${unknown.length > 1 ? 's' : ''} exclu${unknown.length > 1 ? 's' : ''} introuvable${unknown.length > 1 ? 's' : ''} ignoré${unknown.length > 1 ? 's' : ''} : ${unknown.join(', ')}.`, 'warn');
  if (fileName) document.title = `${study.name} · Drone Coverage`;
}

function setupStudyFiles() {
  const input = $('study-file');
  $('study-open').addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    openStudyFile(input.files[0]);
    input.value = '';
  });
  $('study-save').addEventListener('click', saveStudy);
  $('study-name').addEventListener('input', () => {
    markDirty();
    document.title = `${studyName()} · Drone Coverage`;
  });
  $('study-name').addEventListener('keydown', event => { if (event.key === 'Enter') event.target.blur(); });

  // Ctrl+S saves the study, Ctrl+O opens one.
  document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 's') { event.preventDefault(); saveStudy(); }
    if (key === 'o') { event.preventDefault(); input.click(); }
  });

  // Drag a .json study file anywhere on the page.
  const zone = $('drop-zone');
  let depth = 0;
  const hasFiles = event => [...(event.dataTransfer?.types ?? [])].includes('Files');
  window.addEventListener('dragenter', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth++;
    zone.hidden = false;
  });
  window.addEventListener('dragover', event => { if (hasFiles(event)) event.preventDefault(); });
  window.addEventListener('dragleave', event => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) zone.hidden = true;
  });
  window.addEventListener('drop', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    zone.hidden = true;
    openStudyFile(event.dataTransfer.files[0]);
  });

  // Warn before leaving the page with unsaved changes.
  window.addEventListener('beforeunload', event => {
    if (!studyDirty || isEmptyStudy()) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

function refreshColors() {
  for (const port of ports) stylePort(port);
  for (const csb of establishments) styleCsb(csb, true);
}

/* Colours the regions / districts of the covered CSB, once the simplified boundaries are loaded. */
function applyHighlights() {
  if (!regionHighlights || !districtHighlights || !excludedHighlights) return;
  regionHighlights.update(coveredCsbs.map(csb => csb.region));
  districtHighlights.update(coveredCsbs.map(csb => csb.district));
  excludedHighlights.update(establishments.filter(csb => csb.excluded).map(csb => csb.district));
  updateDistrictLabels();
}

/* Full-resolution districts (17 MB) are only needed to check chef-lieu positions for road routing. */
let fullDistricts = null;
function loadFullDistricts() {
  fullDistricts ??= loadJson('data/districts-fournis.geojson').then(prepareBoundaries).catch(error => {
    fullDistricts = null;
    throw error;
  });
  return fullDistricts;
}

async function loadJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Impossible de charger ${path} (${response.status}).`);
  return response.json();
}

function createHighlights(collection, pane, style) {
  const features = new Map();
  for (const feature of collection.features) {
    const name = feature.properties?.name;
    if (typeof name !== 'string' || !name.trim() || features.has(name)) throw new Error('Noms des limites administratives manquants ou dupliqués.');
    features.set(name, feature);
  }
  const layer = L.layerGroup().addTo(map);
  const renderer = L.canvas({ pane });
  const cache = new Map();
  let active = new Set();
  return {
    update(names) {
      const selected = new Set(names.filter(Boolean));
      for (const name of active) if (!selected.has(name)) layer.removeLayer(cache.get(name));
      for (const name of selected) {
        if (active.has(name)) continue;
        if (!features.has(name)) throw new Error(`Limite administrative introuvable : ${name}.`);
        if (!cache.has(name)) cache.set(name, L.geoJSON(features.get(name), { pane, renderer, style, interactive: false }));
        layer.addLayer(cache.get(name));
      }
      active = selected;
    }
  };
}

/* ------------------------------------------------------------------ UI setup */
function setupPlaceSearch() {
  const form = $('place-search');
  const input = $('place-query');
  const list = $('place-results');
  const status = $('place-status');
  const submit = $('place-submit');
  let controller;
  let searchMarker;

  function clearSearch() {
    if (controller) controller.abort();
    controller = null;
    submit.disabled = false;
    list.replaceChildren();
    list.hidden = true;
    status.hidden = true;
    status.textContent = '';
  }

  input.addEventListener('input', clearSearch);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') { clearSearch(); input.blur(); }
    if (event.key === 'ArrowDown' && !list.hidden) { event.preventDefault(); list.querySelector('button')?.focus(); }
  });
  list.addEventListener('keydown', event => {
    const items = [...list.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); items[Math.min(items.length - 1, i + 1)]?.focus(); }
    if (event.key === 'ArrowUp') { event.preventDefault(); (i <= 0 ? input : items[i - 1]).focus(); }
    if (event.key === 'Escape') { clearSearch(); input.focus(); }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const query = input.value.trim();
    clearSearch();
    if (!query) {
      status.textContent = 'Saisissez un nom de lieu.';
      status.hidden = false;
      return;
    }
    controller = new AbortController();
    const current = controller;
    submit.disabled = true;
    status.textContent = 'Recherche en cours…';
    status.hidden = false;
    const timeout = setTimeout(() => current.abort(), 15000);
    try {
      const places = await searchPlaces(query, current.signal);
      if (controller !== current) return;
      if (!places.length) {
        status.textContent = 'Aucun lieu trouvé à Madagascar.';
        return;
      }
      list.replaceChildren();
      places.forEach((place, i) => {
        const button = element('button', 'place-result', place.label);
        button.type = 'button';
        button.style.setProperty('--i', String(i));
        button.addEventListener('click', () => {
          const [lon, lat] = place.coordinates;
          map.closePopup();
          map.flyTo(visibleCenter(L.latLng(lat, lon), 12), 12, { duration: reducedMotion.matches ? 0 : 1.4 });
          if (searchMarker) map.removeLayer(searchMarker);
          searchMarker = L.marker([lat, lon], {
            interactive: false,
            keyboard: false,
            icon: L.divIcon({ className: 'search-marker', html: '<span></span>', iconSize: [34, 34], iconAnchor: [17, 40] })
          }).addTo(map);
          list.hidden = true;
          status.textContent = `Lieu affiché : ${place.label}. Les drone ports restent inchangés.`;
          status.hidden = false;
          setTimeout(() => { if (status.textContent.startsWith('Lieu affiché')) status.hidden = true; }, 5000);
        });
        list.append(button);
      });
      list.hidden = false;
      status.textContent = `${places.length} résultat${places.length > 1 ? 's' : ''}. Choisissez un lieu.`;
    } catch (error) {
      if (controller !== current) return;
      console.error(error);
      status.textContent = current.signal.aborted
        ? 'La recherche a expiré. Réessayez.'
        : 'Recherche indisponible. Vérifiez votre connexion et réessayez.';
    } finally {
      clearTimeout(timeout);
      if (controller === current) {
        controller = null;
        submit.disabled = false;
      }
    }
  });
  document.addEventListener('pointerdown', event => {
    if (!event.target.closest('.map-search')) { list.hidden = true; if (!status.textContent.startsWith('Recherche en cours')) status.hidden = true; }
  });
}

/* Moving pill indicator shared by the tabs and the basemap switch. */
function moveGlider(glider, target) {
  if (!target || !target.offsetWidth) return;
  glider.style.setProperty('--x', `${target.offsetLeft}px`);
  glider.style.setProperty('--w', `${target.offsetWidth}px`);
}

function setupTabs() {
  const tabs = [...document.querySelectorAll('.tab')];
  const ink = document.querySelector('.tab-ink');
  selectTab = id => {
    for (const tab of tabs) {
      const selected = tab.id === id;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      $(tab.getAttribute('aria-controls')).hidden = !selected;
    }
    moveGlider(ink, $(id));
    document.querySelector('.panes').scrollTop = 0;
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      selectTab(tab.id);
      if (mobileQuery.matches) sheet.half();
    });
    tab.addEventListener('keydown', event => {
      const i = tabs.indexOf(tab);
      const next = { ArrowRight: tabs[(i + 1) % tabs.length], ArrowLeft: tabs[(i - 1 + tabs.length) % tabs.length], Home: tabs[0], End: tabs[tabs.length - 1] }[event.key];
      if (!next) return;
      event.preventDefault();
      selectTab(next.id);
      next.focus();
    });
  }
  $('see-results').addEventListener('click', () => selectTab('tab-results'));
  const refresh = () => moveGlider(ink, tabs.find(tab => tab.getAttribute('aria-selected') === 'true'));
  new ResizeObserver(refresh).observe(document.querySelector('.tabs'));
  refresh();
}

function setupSheet() {
  const panel = $('panel');
  const grip = $('sheet-grip');
  const snaps = () => [168, Math.round(window.innerHeight * 0.5), Math.round(window.innerHeight - 140)];
  let state = 1;
  let drag = null;

  function apply(height, animate = true) {
    panel.classList.toggle('is-dragging', !animate);
    document.documentElement.style.setProperty('--sheet-h', `${Math.round(height)}px`);
  }
  function snap(index) {
    state = Math.max(0, Math.min(2, index));
    apply(snaps()[state]);
    grip.setAttribute('aria-expanded', String(state === 2));
  }
  sheet = { peek: () => mobileQuery.matches && snap(0), half: () => mobileQuery.matches && state === 0 && snap(1) };

  grip.addEventListener('pointerdown', event => {
    if (!mobileQuery.matches || !event.isPrimary) return;
    drag = { id: event.pointerId, y: event.clientY, h: panel.offsetHeight, t: performance.now(), moved: false };
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const delta = drag.y - event.clientY;
    if (Math.abs(delta) > 4) drag.moved = true;
    const [min, , max] = snaps();
    apply(Math.max(min - 40, Math.min(max + 20, drag.h + delta)), false);
  });
  grip.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const delta = drag.y - event.clientY;
    const velocity = delta / Math.max(1, performance.now() - drag.t);
    const moved = drag.moved;
    drag = null;
    if (!moved) { snap(state === 2 ? 0 : state + 1); return; }
    if (Math.abs(velocity) > 0.5) { snap(state + (velocity > 0 ? 1 : -1)); return; }
    const height = panel.offsetHeight;
    const points = snaps();
    snap(points.reduce((best, h, i) => Math.abs(h - height) < Math.abs(points[best] - height) ? i : best, 0));
  });
  grip.addEventListener('lostpointercapture', () => { if (drag) { drag = null; snap(state); } });
  grip.addEventListener('keydown', event => {
    if (event.key === 'ArrowUp') { event.preventDefault(); snap(state + 1); }
    if (event.key === 'ArrowDown') { event.preventDefault(); snap(state - 1); }
  });
  grip.addEventListener('click', event => { if (event.detail === 0) snap(state === 2 ? 0 : state + 1); });

  const sync = () => {
    if (mobileQuery.matches) snap(state);
    else { panel.classList.remove('is-dragging'); document.documentElement.style.removeProperty('--sheet-h'); }
  };
  mobileQuery.addEventListener('change', sync);
  window.addEventListener('resize', sync);
  sync();
}

function setupLegend() {
  const toggle = $('legend-toggle');
  const body = $('legend-body');
  const set = open => { toggle.setAttribute('aria-expanded', String(open)); body.hidden = !open; };
  toggle.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'));
  set(!mobileQuery.matches);
}

function setupShortcuts() {
  document.addEventListener('keydown', event => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if (event.key === '/' && !typing) { event.preventDefault(); $('place-query').focus(); }
  });
}

function setupRadius() {
  radius.addEventListener('change', applyRadius);
  radius.addEventListener('keydown', event => { if (event.key === 'Enter') applyRadius(); });
  slider.addEventListener('input', onSliderInput);
  slider.addEventListener('change', () => { if (fullRenderTimer) renderAll(); });
  for (const button of document.querySelectorAll('.presets button')) {
    button.addEventListener('click', () => {
      radius.value = button.dataset.km;
      applyRadius();
      const port = activePort();
      if (port && !reducedMotion.matches) map.flyToBounds(port.layers.ring.getBounds(), { ...mapPadding(), duration: 0.9 });
    });
  }
  $('radius-all').addEventListener('click', applyRadiusToAll);
  syncRadiusUi();
}

function finishBoot() {
  const boot = $('loading');
  boot.classList.add('is-done');
  document.body.classList.add('is-ready');
  setTimeout(() => { boot.hidden = true; }, 950);
}

/* ------------------------------------------------------------------ init */
async function init() {
  setupTabs();
  setupSheet();
  setupLegend();
  setupShortcuts();
  try {
    if (!window.L) throw new Error('La carte Leaflet est inaccessible. Vérifiez votre connexion Internet.');
    map = L.map('map', { zoomControl: false, zoomSnap: 0.25, wheelPxPerZoomLevel: 90 });
    map.fitBounds(MADAGASCAR, { ...mapPadding(), animate: false });
    const mapObserver = new ResizeObserver(() => map.invalidateSize({ pan: false, debounceMoveend: true }));
    mapObserver.observe($('map'));
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    setupPlaceSearch();
    setupRadius();

    const tileLayer = (url, options) => {
      const layer = L.tileLayer(url, options);
      layer.on('tileerror', () => {
        $('map-error').textContent = 'Certaines images de la carte sont indisponibles. Vérifiez votre connexion ou essayez un autre fond.';
        $('map-error').hidden = false;
      });
      return layer;
    };
    const dark = L.layerGroup([
      tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 16, attribution: 'Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, GIS User Community' }),
      tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 16 })
    ]).addTo(map);
    const standard = L.layerGroup([
      tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' })
    ]);
    const satellite = L.layerGroup([
      tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Esri, Vantor, Earthstar Geographics, GIS User Community' }),
      tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, GIS User Community' })
    ]);
    const basemaps = [['map-dark', dark], ['map-standard', standard], ['map-satellite', satellite]];
    const glider = document.querySelector('.switch-glider');
    let activeBasemap = dark;
    document.body.dataset.basemap = 'map-dark';
    setBasemap = id => {
      const layer = basemaps.find(([key]) => key === id)?.[1];
      if (!layer || layer === activeBasemap) return;
      map.removeLayer(activeBasemap);
      $('map-error').hidden = true;
      layer.addTo(map);
      activeBasemap = layer;
      for (const [otherId, other] of basemaps) $(otherId).setAttribute('aria-pressed', String(other === layer));
      document.body.dataset.basemap = id;
      moveGlider(glider, $(id));
      refreshColors();
      markDirty();
    };
    for (const [id] of basemaps) $(id).addEventListener('click', () => setBasemap(id));
    const refreshGlider = () => moveGlider(glider, document.querySelector('.map-switch [aria-pressed="true"]'));
    new ResizeObserver(refreshGlider).observe(document.querySelector('.map-switch'));
    refreshGlider();

    // Startup only needs the pre-computed CSB file (~100 KB); see scripts/prepare-data.mjs.
    const data = await loadJson('data/app/csb.json');
    if (!Array.isArray(data?.csb) || !Array.isArray(data.regions) || !Array.isArray(data.districts)) {
      throw new Error('Fichier data/app/csb.json invalide. Relancez « node scripts/prepare-data.mjs ».');
    }
    dataFingerprintValue = dataFingerprint(data.sources);
    for (const [name, z] of [['coverage-regions', '390'], ['coverage-districts', '395'], ['port-zones', '398'], ['radar', '405'], ['labels', '450'], ['fx', '650']]) {
      const pane = map.createPane(name);
      pane.style.zIndex = z;
      pane.style.pointerEvents = 'none'; // district labels re-enable pointer events on themselves
    }
    portRenderer = L.svg({ pane: 'port-zones' });
    // Simplified boundaries are only drawn as highlights: load them in the background.
    Promise.all([loadJson('data/app/regions.geojson'), loadJson('data/app/districts.geojson')])
      .then(([regionData, districtData]) => {
        regionHighlights = createHighlights(regionData, 'coverage-regions', { color: '#a78bfa', weight: 1.6, opacity: 0.9, dashArray: '6 6', fillColor: '#a78bfa', fillOpacity: 0.07 });
        districtHighlights = createHighlights(districtData, 'coverage-districts', { color: '#56d3ff', weight: 1.2, opacity: 0.85, fillColor: '#56d3ff', fillOpacity: 0.16 });
        excludedHighlights = createHighlights(districtData, 'coverage-districts', { color: '#94a3b8', weight: 1.4, opacity: 0.9, dashArray: '3 5', fillColor: '#0f172a', fillOpacity: 0.45 });
        for (const feature of districtData.features) {
          if (Array.isArray(feature.properties?.label)) labelAnchors.set(feature.properties.name, feature.properties.label);
        }
        applyHighlights();
      })
      .catch(error => {
        console.error(error);
        $('map-error').textContent = 'Les limites administratives n’ont pas pu être affichées. La couverture reste calculée normalement.';
        $('map-error').hidden = false;
      });
    markerLayer = L.layerGroup().addTo(map);
    const csbRenderer = L.canvas({ padding: 0.3, tolerance: 1 });
    for (const entry of data.csb) {
      const [name, lon, lat, regionIndex, districtIndex] = Array.isArray(entry) ? entry : [];
      if (typeof name !== 'string' || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) continue;
      const coordinates = [lon, lat];
      const csb = { name, coordinates, covered: false, covering: [], serving: null, nearest: null, styleKey: 'off', region: data.regions[regionIndex] ?? null, district: data.districts[districtIndex] ?? null };
      csb.marker = L.circleMarker([coordinates[1], coordinates[0]], { ...defaultStyle, renderer: csbRenderer, bubblingMouseEvents: false }).addTo(markerLayer);
      csb.marker.bindPopup(() => createCsbPopup(csb), { maxWidth: 300, autoPanPaddingTopLeft: L.point(mobileQuery.matches ? 20 : 440, 90) });
      csb.marker.on('popupopen', () => { popupCsb = csb; refreshPopup(); });
      csb.marker.on('popupclose', () => { if (popupCsb === csb) popupCsb = null; });
      establishments.push(csb);
    }
    if (!establishments.length) throw new Error('Aucun CSB valide trouvé dans le fichier de données.');

    map.on('zoomstart', () => { for (const port of ports) port.layers.radar.getElement()?.classList.add('is-hidden'); });
    // Decorative animations are paused while the map moves, so every frame goes to the map itself.
    map.on('movestart zoomstart', () => document.body.classList.add('map-moving'));
    map.on('moveend zoomend', () => document.body.classList.remove('map-moving'));
    map.on('zoomend', () => { for (const port of ports) updateRadar(port); layoutLabels(); });
    $('toggle-labels').addEventListener('change', event => {
      showLabels = event.target.checked;
      layoutLabels();
      markDirty();
    });
    // A click that only closes an open popup must not drop a new port.
    map.on('popupopen', () => { popupOpen = true; });
    map.on('popupclose', () => { popupOpen = false; popupClosedAt = performance.now(); });
    map.on('click', event => {
      if (popupOpen || performance.now() - popupClosedAt < 350) return;
      addPort(event.latlng);
    });
    $('route-calculate').addEventListener('click', runRoadAnalysis);
    $('reset').addEventListener('click', resetAll);
    $('print-report-button').addEventListener('click', printReport);
    $('export-excel').addEventListener('click', exportExcel);
    window.addEventListener('beforeprint', prepareReport);
    $('fit').addEventListener('click', () => {
      if (!ports.length) return;
      const bounds = ports.reduce((all, port) => all.extend(port.layers.ring.getBounds()), L.latLngBounds(ports[0].layers.ring.getBounds()));
      if (mobileQuery.matches) sheet.peek();
      map.flyToBounds(bounds, { ...mapPadding(), duration: reducedMotion.matches ? 0 : 1 });
    });
    $('results-filter').addEventListener('input', event => {
      resultsFilter = event.target.value;
      if (ports.length) renderResults(coveredCsbs);
    });
    $('loading').querySelector('.boot-text').textContent = `${establishments.length.toLocaleString('fr-FR')} CSB chargés`;
    setupStudyFiles();
    recompute();
    studyReady = true;
    updateStudyStatus();
    finishBoot();
  } catch (error) {
    console.error(error);
    finishBoot();
    $('error').textContent = `Chargement impossible : ${error.message}`;
    $('error').hidden = false;
  }
}

init();
