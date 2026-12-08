/* global document, window */
// The page of the inverter monitoring UI. It calls the app through the UI
// server (/api/...), which adds the token of the tenant named in X-UI-Tenant.
// All text from the app goes into the page as text, never as HTML.

/** The seeded tenants and plants of blueprint A-7. */
const TENANTS = {
  'tenant-a': { label: 'Tenant A', plant: 'P-A' },
  'tenant-b': { label: 'Tenant B', plant: 'P-B' },
};
const REFRESH_MS = 5_000;
const MAX_ROWS = 200;
const SVG_NS = 'http://www.w3.org/2000/svg';

const STATUS = {
  FRESH: { label: 'Fresh', icon: '✓', tone: 'good' },
  STALE: { label: 'Stale', icon: '!', tone: 'warn' },
  NO_READING: { label: 'No reading', icon: '–', tone: '' },
};

const HINTS = {
  FUTURE_MEASUREMENT:
    ' The clock of the app may be pinned by an acceptance run; restart the app to release it.',
  UI_APP_UNREACHABLE: ' Start it with "npm run start:local".',
};

const state = {
  tenant: 'tenant-a',
  /** Asset IDs shown for this tenant. */
  watch: [],
  selected: null,
  /** assetId -> { data } | { error } from GET /inverters/{id}/latest */
  latest: new Map(),
  /** { data } | { error } from GET /inverters/{selected} */
  detail: null,
  /** { data } | { error } from GET /inverters/{selected}/history */
  history: null,
};

// ---------- small helpers ----------

const $ = (id) => document.getElementById(id);
const enc = encodeURIComponent;

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) {
      element.addEventListener(name.slice(2), value);
    } else if (value !== null && value !== undefined) {
      element.setAttribute(name, value);
    }
  }
  element.append(...children.filter((child) => child !== null && child !== undefined));
  return element;
}

function svg(tag, attributes = {}, text) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const timeOnly = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' });
const hourMinute = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const dayHourMinute = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatInstant(iso) {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? String(iso) : dateTime.format(ms);
}

function formatKw(kw) {
  return kw.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

function formatAge(ms) {
  if (!(ms >= 1000)) {
    return 'just now';
  }
  const seconds = Math.floor(ms / 1000);
  const units = [
    ['d', Math.floor(seconds / 86_400)],
    ['h', Math.floor(seconds / 3600) % 24],
    ['min', Math.floor(seconds / 60) % 60],
    ['s', seconds % 60],
  ];
  const first = units.findIndex(([, amount]) => amount > 0);
  const parts = units
    .slice(first, first + 2)
    .filter(([, amount]) => amount > 0)
    .map(([unit, amount]) => `${amount} ${unit}`);
  return `${parts.join(' ')} ago`;
}

// ---------- the app, through the UI server ----------

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api(method, path, body) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        'X-UI-Tenant': state.tenant,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'UI_SERVER_UNREACHABLE', 'The UI server did not answer. Is it running?');
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    // An empty or non-JSON body; the status still tells the result.
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.code ?? 'ERROR',
      data?.message ?? `The request failed with status ${response.status}.`,
    );
  }
  return { status: response.status, data };
}

const settle = (promise) =>
  promise.then(
    ({ data }) => ({ data }),
    (error) => ({ error }),
  );

function describeError(error) {
  if (error instanceof ApiError) {
    const prefix = error.status > 0 ? `${error.status} ${error.code}` : error.code;
    return `${prefix}: ${error.message}${HINTS[error.code] ?? ''}`;
  }
  return error instanceof Error ? error.message : String(error);
}

// ---------- what this browser remembers ----------

function readStored(key, fallback) {
  try {
    const value = JSON.parse(window.localStorage.getItem(`inverter-ui.${key}`));
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function store(key, value) {
  try {
    window.localStorage.setItem(`inverter-ui.${key}`, JSON.stringify(value));
  } catch {
    // Storage is unavailable; the page still works until it is reloaded.
  }
}

function loadTenant(tenant) {
  const watch = readStored(`watch.${tenant}`, []);
  const selected = readStored(`selected.${tenant}`, null);
  state.tenant = tenant;
  state.watch = Array.isArray(watch) ? watch.filter((id) => typeof id === 'string') : [];
  state.selected = state.watch.includes(selected) ? selected : (state.watch[0] ?? null);
  state.latest = new Map();
  state.detail = null;
  state.history = null;
}

function saveTenant() {
  store('tenant', state.tenant);
  store(`watch.${state.tenant}`, state.watch);
  store(`selected.${state.tenant}`, state.selected);
}

function select(assetId) {
  if (state.selected !== assetId) {
    state.selected = assetId;
    state.detail = null;
    state.history = null;
  }
  saveTenant();
}

function track(assetId) {
  if (!state.watch.includes(assetId)) {
    state.watch.push(assetId);
  }
  select(assetId);
}

function untrack(assetId) {
  state.watch = state.watch.filter((id) => id !== assetId);
  state.latest.delete(assetId);
  if (state.selected === assetId) {
    select(state.watch[0] ?? null);
  }
  saveTenant();
}

// ---------- refresh ----------

let generation = 0;
let inFlight = 0;

/** Reloads everything on screen. A forced refresh supersedes one in flight. */
async function refresh({ force = false } = {}) {
  if (!force && inFlight > 0) {
    return;
  }
  generation += 1;
  const mine = generation;
  inFlight += 1;
  try {
    const ids = [...state.watch];
    const selected = state.selected;
    const [health, latest, detail, history] = await Promise.all([
      settle(api('GET', '/health')),
      Promise.all(ids.map((id) => settle(api('GET', `/inverters/${enc(id)}/latest`)))),
      selected === null ? null : settle(api('GET', `/inverters/${enc(selected)}`)),
      selected === null ? null : settle(api('GET', `/inverters/${enc(selected)}/history`)),
    ]);
    if (mine !== generation) {
      return;
    }
    state.latest = new Map(ids.map((id, index) => [id, latest[index]]));
    state.detail = detail;
    state.history = history;
    renderHealth(health);
    $('updated').textContent =
      `Updated ${timeOnly.format(Date.now())} · refreshes every ${REFRESH_MS / 1000} s`;
    render();
  } finally {
    inFlight -= 1;
  }
}

// ---------- rendering ----------

function badge({ label, icon, tone }) {
  return h('span', { class: 'badge' }, h('span', { class: `dot ${tone}`, 'aria-hidden': 'true' }, icon), label);
}

function renderHealth(health) {
  let look;
  if (health.error === undefined) {
    look = { label: 'App ready', icon: '✓', tone: 'good' };
  } else if (health.error.status === 503) {
    look = { label: 'App not ready', icon: '!', tone: 'warn' };
  } else if (health.error.status === 502) {
    look = { label: 'App unreachable', icon: '×', tone: 'bad' };
  } else {
    look = { label: 'UI server unreachable', icon: '×', tone: 'bad' };
  }
  const pill = $('health');
  pill.replaceChildren(...badge(look).childNodes);
  pill.title = health.error === undefined ? '' : describeError(health.error);
}

function cardBody(entry) {
  if (entry === undefined) {
    return [h('span', { class: 'muted' }, 'Loading…')];
  }
  if (entry.error !== undefined) {
    const notFound = entry.error.status === 404;
    return [
      badge({ label: notFound ? 'Not found' : 'Error', icon: '×', tone: 'bad' }),
      h(
        'span',
        { class: 'muted' },
        notFound
          ? `No such inverter for ${TENANTS[state.tenant].label}.`
          : describeError(entry.error),
      ),
    ];
  }
  const { status, powerKw, measuredAt, asOf, telemetrySourceId } = entry.data;
  const hasReading = powerKw !== null && measuredAt !== null;
  return [
    badge(STATUS[status] ?? { label: String(status), icon: '?', tone: '' }),
    h(
      'span',
      { class: 'card-power' },
      hasReading ? formatKw(powerKw) : '—',
      hasReading ? h('small', {}, ' kW') : null,
    ),
    h('span', { class: 'muted' }, `Source ${telemetrySourceId}`),
    // Requirements 2 and 3: the measurement time is shown, not only its age.
    ...(hasReading
      ? [
          h('span', { class: 'muted', title: measuredAt }, `Measured ${formatInstant(measuredAt)}`),
          h('span', { class: 'muted' }, formatAge(Date.parse(asOf) - Date.parse(measuredAt))),
        ]
      : [h('span', { class: 'muted' }, 'Waiting for the first reading')]),
  ];
}

function renderCards() {
  $('cards').replaceChildren(
    ...state.watch.map((assetId) =>
      h(
        'div',
        { class: assetId === state.selected ? 'card selected' : 'card' },
        h(
          'button',
          {
            type: 'button',
            class: 'card-main',
            'aria-pressed': String(assetId === state.selected),
            onclick: () => {
              select(assetId);
              render();
              void refresh({ force: true });
            },
          },
          h('span', { class: 'card-id' }, assetId),
          ...cardBody(state.latest.get(assetId)),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'card-remove',
            title: 'Stop showing this inverter (it stays in the app)',
            'aria-label': `Stop showing ${assetId}`,
            onclick: () => {
              untrack(assetId);
              render();
              void refresh({ force: true });
            },
          },
          '×',
        ),
      ),
    ),
  );
  $('cards-empty').hidden = state.watch.length > 0;
}

function timeCell(iso) {
  return h('td', { title: iso }, formatInstant(iso));
}

let tablesKey = '';
/** The inverter whose readings the table shows, to scroll a newly shown one to its newest row. */
let readingsAsset = null;

function renderDetail() {
  const section = $('detail');
  section.hidden = state.selected === null;
  if (state.selected === null) {
    return;
  }
  $('detail-title').textContent = `Inverter ${state.selected}`;

  const latest = state.latest.get(state.selected);
  $('detail-status').replaceChildren(
    ...(latest?.data === undefined
      ? []
      : [badge(STATUS[latest.data.status] ?? { label: latest.data.status, icon: '?', tone: '' })]),
  );

  const error = state.detail?.error ?? state.history?.error;
  $('detail-error').hidden = error === undefined;
  $('detail-error').textContent = error === undefined ? '' : describeError(error);
  const details = state.detail?.data;
  const history = state.history?.data;
  $('detail-body').hidden = details === undefined || history === undefined;
  if (details === undefined || history === undefined) {
    tablesKey = '';
    return;
  }

  $('detail-meta').replaceChildren(
    ...[
      ['Plant', details.plantId, null],
      ['Active source', details.telemetrySourceId, null],
      ['Registered', formatInstant(details.registeredAt), details.registeredAt],
    ].map(([term, value, title]) => h('div', {}, h('dt', {}, term), h('dd', { title }, value))),
  );

  // The tables and the chart are rebuilt only when their data changed, so a
  // refresh does not reset the scroll position or the chart's tooltip.
  const key = JSON.stringify([details.assignments, history.readings]);
  if (key === tablesKey) {
    return;
  }
  tablesKey = key;

  $('assignments').replaceChildren(
    ...details.assignments.map((assignment) =>
      h(
        'tr',
        {},
        h('td', {}, assignment.telemetrySourceId),
        timeCell(assignment.validFrom),
        assignment.validTo === null ? h('td', {}, 'Active') : timeCell(assignment.validTo),
      ),
    ),
  );

  // Oldest first, as requirement 2 orders history, so new readings join at the
  // bottom. The table follows them while it is scrolled to the bottom, or when
  // another inverter is shown; a reader who scrolled up keeps their place.
  const count = history.readings.length;
  $('readings-title').textContent =
    count > MAX_ROWS
      ? `Readings (${count}, oldest first; the newest ${MAX_ROWS} are listed)`
      : `Readings (${count}, oldest first)`;
  const readingsWrap = $('readings').closest('.table-wrap');
  const followNewest =
    readingsAsset !== state.selected ||
    readingsWrap.scrollHeight - readingsWrap.scrollTop - readingsWrap.clientHeight < 4;
  readingsAsset = state.selected;
  $('readings').replaceChildren(
    ...history.readings
      .slice(-MAX_ROWS)
      .map((reading) =>
        h(
          'tr',
          {},
          timeCell(reading.measuredAt),
          h('td', { class: 'num' }, formatKw(reading.powerKw)),
          h('td', {}, reading.telemetrySourceId),
          h('td', {}, reading.eventId),
          timeCell(reading.receivedAt),
        ),
      ),
  );
  if (followNewest) {
    readingsWrap.scrollTop = readingsWrap.scrollHeight;
  }

  chartData = { readings: history.readings, assignments: details.assignments };
  drawChart();
}

function render() {
  renderCards();
  renderDetail();
}

// ---------- chart: power over measurement time, one series ----------

let chartData = null;
let chartWidth = 0;

/** Axis ticks from 0 to a round number at or above max. */
function niceTicks(max) {
  const top = max > 0 ? max : 1;
  const rough = top / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((size) => size >= rough);
  const ticks = [];
  for (let index = 0; index * step < top + step; index += 1) {
    ticks.push(Number((index * step).toPrecision(12)));
    if (index * step >= top) {
      break;
    }
  }
  return ticks;
}

function drawChart() {
  const container = $('chart');
  if (chartData === null || container.clientWidth === 0) {
    return;
  }
  const points = chartData.readings
    .map((reading) => ({ t: Date.parse(reading.measuredAt), kw: reading.powerKw, reading }))
    .filter((point) => Number.isFinite(point.t) && Number.isFinite(point.kw));
  chartWidth = container.clientWidth;
  if (points.length === 0) {
    container.replaceChildren(h('div', { class: 'chart-empty' }, 'No readings yet.'));
    return;
  }

  // A replacement shows as a dashed line where the new source takes over.
  const markers = chartData.assignments
    .slice(1)
    .map((assignment) => ({ t: Date.parse(assignment.validFrom), label: assignment.telemetrySourceId }))
    .filter((marker) => Number.isFinite(marker.t));

  const times = [...points, ...markers].map((item) => item.t);
  let tMin = Math.min(...times);
  let tMax = Math.max(...times);
  if (tMin === tMax) {
    tMin -= 60_000;
    tMax += 60_000;
  }
  const yTicks = niceTicks(Math.max(...points.map((point) => point.kw)));
  const yMax = yTicks.at(-1);
  const yLabels = yTicks.map(formatKw);

  const width = chartWidth;
  const height = 240;
  const left = Math.max(36, Math.max(...yLabels.map((label) => label.length)) * 7 + 14);
  const right = 16;
  const top = 22;
  const bottom = 26;
  const x = (t) => left + ((t - tMin) / (tMax - tMin)) * (width - left - right);
  const y = (kw) => top + (1 - kw / yMax) * (height - top - bottom);

  const root = svg('svg', {
    viewBox: `0 0 ${width} ${height}`,
    height,
    tabindex: 0,
    role: 'img',
    'aria-label':
      `Power over time, ${points.length} readings. Use the left and right arrow keys to read ` +
      'values. The table below lists every reading.',
  });

  yTicks.forEach((tick, index) => {
    root.append(
      svg('line', { class: tick === 0 ? 'axis' : 'grid', x1: left, x2: width - right, y1: y(tick), y2: y(tick) }),
      svg('text', { x: left - 8, y: y(tick) + 4, 'text-anchor': 'end' }, yLabels[index]),
    );
  });

  const span = tMax - tMin;
  const xFormat = span < 600_000 ? timeOnly : span < 86_400_000 ? hourMinute : dayHourMinute;
  const xTickCount = width < 520 ? 3 : 5;
  for (let index = 0; index < xTickCount; index += 1) {
    const t = tMin + (span * index) / (xTickCount - 1);
    const anchor = index === 0 ? 'start' : index === xTickCount - 1 ? 'end' : 'middle';
    root.append(svg('text', { x: x(t), y: height - 8, 'text-anchor': anchor }, xFormat.format(t)));
  }

  for (const marker of markers) {
    const mx = x(marker.t);
    const nearRight = mx > width - 90;
    root.append(
      svg('line', { class: 'marker', x1: mx, x2: mx, y1: top, y2: height - bottom }),
      svg(
        'text',
        { x: nearRight ? mx - 4 : mx + 4, y: top - 8, 'text-anchor': nearRight ? 'end' : 'start' },
        `Source ${marker.label} from here`,
      ),
    );
  }

  if (points.length === 1) {
    root.append(svg('circle', { class: 'point', cx: x(points[0].t), cy: y(points[0].kw), r: 4 }));
  } else {
    const path = points
      .map((point, index) => `${index === 0 ? 'M' : 'L'}${x(point.t).toFixed(1)} ${y(point.kw).toFixed(1)}`)
      .join('');
    root.append(svg('path', { class: 'line', d: path }));
  }

  // Hover layer: a crosshair that snaps to the nearest reading, and a tooltip.
  const crosshair = svg('line', { class: 'crosshair', y1: top, y2: height - bottom, visibility: 'hidden' });
  const dot = svg('circle', { class: 'point', r: 5, visibility: 'hidden' });
  root.append(crosshair, dot);
  const tooltip = h('div', { class: 'tooltip', hidden: '' });
  let current = null;

  const show = (index) => {
    current = index;
    const point = points[index];
    const px = x(point.t);
    crosshair.setAttribute('x1', px);
    crosshair.setAttribute('x2', px);
    crosshair.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', px);
    dot.setAttribute('cy', y(point.kw));
    dot.setAttribute('visibility', 'visible');
    tooltip.replaceChildren(
      h('strong', {}, `${formatKw(point.kw)} kW`),
      h('span', {}, formatInstant(point.reading.measuredAt)),
      h('span', {}, `Source ${point.reading.telemetrySourceId} · event ${point.reading.eventId}`),
    );
    tooltip.hidden = false;
    const onLeftHalf = px < width / 2;
    tooltip.style.left = onLeftHalf ? `${px + 12}px` : '';
    tooltip.style.right = onLeftHalf ? '' : `${width - px + 12}px`;
  };
  const hide = () => {
    crosshair.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
    tooltip.hidden = true;
  };

  root.addEventListener('pointermove', (event) => {
    const box = root.getBoundingClientRect();
    const px = ((event.clientX - box.left) * width) / box.width;
    let nearest = 0;
    for (let index = 1; index < points.length; index += 1) {
      if (Math.abs(x(points[index].t) - px) < Math.abs(x(points[nearest].t) - px)) {
        nearest = index;
      }
    }
    show(nearest);
  });
  root.addEventListener('pointerleave', () => {
    if (document.activeElement !== root) {
      hide();
    }
  });
  root.addEventListener('focus', () => show(current ?? points.length - 1));
  root.addEventListener('blur', hide);
  root.addEventListener('keydown', (event) => {
    const last = points.length - 1;
    const from = current ?? last;
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      show(Math.min(last, Math.max(0, to)));
    }
  });

  container.replaceChildren(root, tooltip);
}

// ---------- forms ----------

function setNotice(text, isError = false) {
  const notice = $('notice');
  notice.hidden = text === null;
  notice.textContent = text ?? '';
  notice.className = isError ? 'notice error' : 'notice';
}

/** Runs an action on submit; it returns the success message, or null for none. */
function onSubmit(formId, action) {
  const form = $(formId);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    action(form)
      .then(
        (message) => {
          if (message !== null) {
            setNotice(message);
          }
        },
        (error) => setNotice(describeError(error), true),
      )
      .finally(() => {
        button.disabled = false;
        render();
        void refresh({ force: true });
      });
  });
}

let eventCounter = 0;

onSubmit('register-form', async (form) => {
  const assetId = form.elements.assetId.value.trim();
  const telemetrySourceId = form.elements.telemetrySourceId.value.trim();
  const plant = TENANTS[state.tenant].plant;
  const { data } = await api('POST', `/plants/${enc(plant)}/inverters`, { assetId, telemetrySourceId });
  track(data.assetId);
  form.reset();
  return `Registered inverter ${data.assetId} with source ${data.telemetrySourceId} in plant ${data.plantId}.`;
});

onSubmit('track-form', async (form) => {
  const assetId = form.elements.assetId.value.trim();
  const { data } = await api('GET', `/inverters/${enc(assetId)}`);
  track(data.assetId);
  form.reset();
  return `Showing inverter ${data.assetId}.`;
});

onSubmit('send-form', async (form) => {
  const source = state.detail?.data?.telemetrySourceId;
  if (source === undefined) {
    throw new Error('The inverter is not loaded yet.');
  }
  const powerWatts = Math.round(Number(form.elements.powerKw.value) * 1000);
  eventCounter += 1;
  const eventId = `ui-${Date.now().toString(36)}-${eventCounter}`;
  const { data } = await api('POST', '/telemetry/readings', {
    telemetrySourceId: source,
    eventId,
    measuredAt: new Date().toISOString(),
    powerWatts,
  });
  return `Reading ${data.eventId} from source ${data.telemetrySourceId}: ${data.result} (${formatKw(powerWatts / 1000)} kW).`;
});

onSubmit('replace-form', async (form) => {
  const assetId = state.selected;
  const current = state.detail?.data?.telemetrySourceId;
  if (assetId === null || current === undefined) {
    throw new Error('The inverter is not loaded yet.');
  }
  const newTelemetrySourceId = form.elements.newTelemetrySourceId.value.trim();
  const confirmed = window.confirm(
    `Replace source ${current} of inverter ${assetId} with ${newTelemetrySourceId}?\n\n` +
      `Readings from ${current} measured from now on will be rejected. ` +
      `${current} becomes free and can be assigned again later, to this or another inverter.`,
  );
  if (!confirmed) {
    return null;
  }
  const { data } = await api('POST', `/inverters/${enc(assetId)}/replace`, { newTelemetrySourceId });
  form.reset();
  return `Replaced source ${data.previousTelemetrySourceId} with ${data.telemetrySourceId} at ${formatInstant(data.replacedAt)}.`;
});

// ---------- start ----------

const tenantSelect = $('tenant');
const storedTenant = readStored('tenant', 'tenant-a');
loadTenant(Object.hasOwn(TENANTS, storedTenant) ? storedTenant : 'tenant-a');
tenantSelect.value = state.tenant;
tenantSelect.addEventListener('change', () => {
  loadTenant(tenantSelect.value);
  saveTenant();
  setNotice(null);
  tablesKey = '';
  render();
  void refresh({ force: true });
});

new window.ResizeObserver(() => {
  if ($('chart').clientWidth !== chartWidth) {
    drawChart();
  }
}).observe($('chart'));

window.setInterval(() => {
  if (!document.hidden) {
    void refresh();
  }
}, REFRESH_MS);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    void refresh();
  }
});

render();
void refresh({ force: true });
