// Browser UI: code editor on the left, circuit simulation on the right.
// Simulation logic lives in src/sim and is shared with the Node tests, so
// what the tests verify is what runs here.

import '@wokwi/elements';
import './elements/hc595-element.mjs';
import './elements/modules.mjs';
import './elements/pico-element.mjs';
import { fontA00 } from '@wokwi/elements/dist/esm/lcd1602-font-a00.js';
import { Simulation, fakeRamSize, resetSimulation } from '../src/sim/simulation.mjs';
import { BOARDS, boardLanguage, boardPinNames } from '../src/sim/boards.mjs';
import { RealtimeLoop } from '../src/sim/realtime.mjs';
import { parseDiagram } from '../src/sim/diagram.mjs';
import { checkWiring } from '../src/sim/wiring.mjs';
import { partPins } from '../src/sim/parts/index.mjs';
import { CodeEditor } from './editor.mjs';
import { CircuitHistory, describeChange } from './circuit-history.mjs';
import { backend, compileUrl, isStatic } from './backend.mjs';
import { renderMarkdown } from './markdown.mjs';
import {
  BOARD_IDS, BOARD_KEYS, BOARD_TYPES, CATALOG, CATEGORIES, CONTROLS, PROPS, WIRE_COLORS, newDiagram, newSketch,
} from './catalog.mjs';

const $ = (id) => document.getElementById(id);
const ui = {
  select: $('project-select'), status: $('status'),
  left: $('left'), divider: $('divider'), fileTabs: $('file-tabs'), fileMenuButton: $('file-menu-button'), fileMenu: $('file-menu'),
  editor: $('editor'), libraries: $('libraries'), blocks: $('blocks'),
  simView: $('sim-view'), description: $('description'),
  canvas: $('canvas'), world: $('world'), parts: $('parts'), wires: $('wires'), pins: $('pins'),
  run: $('run'), pause: $('pause'), reset: $('reset'), add: $('add'), more: $('more'), addMenu: $('add-menu'), moreMenu: $('more-menu'),
  simInfo: $('sim-info'), simTime: $('sim-time'), simSpeed: $('sim-speed'), overlay: $('overlay'),
  warnings: $('warnings'), history: $('history'), undo: $('undo'), redo: $('redo'),
  monitor: $('monitor'), monitorTitle: $('monitor-title'), monitorClear: $('monitor-clear'), monitorClose: $('monitor-close'),
  serial: $('serial'), serialInput: $('serial-input'),
  partsSearch: $('parts-search'), partsList: $('parts-list'), props: $('props'), controls: $('controls'),
  dialog: $('dialog'),
  phoneStatus: $('phone-status'), phoneRun: $('phone-run'), paneTabs: [...document.querySelectorAll('.phone-tab')],
};
// Phones (the layout in style.css for screens up to 760px wide) show one pane at a time;
// touch screens get finger-sized targets, pinch to zoom and no keyboard popping up uninvited.
const phone = matchMedia('(max-width: 760px)');
const coarse = matchMedia('(pointer: coarse)');
const SVG_NS = 'http://www.w3.org/2000/svg';
const DIAGRAM_FILE = 'diagram.json';
const LIBRARIES_TAB = '@libraries';
const BLOCKS_TAB = '@blocks';          // the drag-and-drop editor of a blocks project
const BLOCKS_FILE = 'blocks.json';     // its blocks; the sketch is made from them
const SOURCE_FILE = /\.(ino|h|hpp|c|cpp|py)$/;
// The Pico's MicroPython firmware and the RP2040 boot ROM (frontend/web/firmware/pico/README.md).
const PICO_FIRMWARE = { firmware: 'firmware/pico/micropython-rpi-pico-v1.29.0.uf2', bootrom: 'firmware/pico/rp2040-bootrom-b1.bin', version: 'MicroPython v1.29.0' };
const BOARD_NAMES = { uno: 'Arduino Uno', nano: 'Arduino Nano', mega: 'Arduino Mega 2560', pico: 'Raspberry Pi Pico' };
// 'arduino' or 'micropython': what the project's board is programmed in.
const projectLanguage = () => boardLanguage(BOARDS[BOARD_TYPES[boardKey()]]);
const editsKey = (slug) => `rel-simulator:edits:${slug}`;
const NEW_PROJECT = '@new';
// Hash of a project: "#blink" for an example, "#my/<slug>" for one of the user's own.
const projectKey = (kind, slug) => (kind === 'mine' ? `my/${slug}` : slug);
// Diagram types drawn by this project's own elements.
const TAGS = {
  'wokwi-74hc595': 'rel-74hc595',
  'board-ssd1306': 'rel-ssd1306',
  'wokwi-tm1637-7segment': 'rel-tm1637',
  'wokwi-max7219-matrix': 'rel-max7219-matrix',
  'board-ili9341-cap-touch': 'rel-ili9341-cap-touch',
  'wokwi-pi-pico': 'rel-pi-pico',
};

let projects = [];
let mine = [];           // the user's own projects (my-projects/, or this browser in the online demo)
let project = null;      // { kind: 'example' | 'mine', slug, key, meta, original, files, active }
let diagram = null;      // parsed diagram.json, or null while it is invalid
const partEls = new Map();
let sim = null;
let loop = null;
let loadToken = 0;
let compiling = false;
let selection = null;    // { kind: 'part', id } | { kind: 'wire', index }
let wiringFrom = null;   // endpoint "part:pin" while drawing a wire
const view = { x: 0, y: 0, scale: 1, auto: true };
let blocksModule = null;   // web/blocks-editor.mjs (Blockly), loaded on first use
let blocksEditor = null;

// ---------------------------------------------------------------- status

function setStatus(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = `status ${kind}`;
  ui.phoneStatus.textContent = text;   // the phone layout shows it in the bottom bar
  ui.phoneStatus.className = `phone-status ${kind}`;
}

// ---------------------------------------------------------------- phone layout: Code | Run | Circuit

function showPane(name) {
  if (document.body.dataset.pane === name) return;
  document.body.dataset.pane = name;
  for (const tab of ui.paneTabs) {
    const active = tab.dataset.pane === name;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-pressed', String(active));
  }
  closeMenus();
  if (name === 'code' && project?.active === BLOCKS_TAB) blocksEditor?.shown();
}

for (const tab of ui.paneTabs) {
  tab.classList.toggle('active', tab.dataset.pane === document.body.dataset.pane);
  tab.addEventListener('click', () => showPane(tab.dataset.pane));
}
ui.phoneRun.addEventListener('click', () => toggleRun());
// Turning a phone (or resizing a window) across the breakpoint: blocks hidden until now get their size.
phone.addEventListener('change', () => requestAnimationFrame(() => { if (project?.active === BLOCKS_TAB) blocksEditor?.shown(); }));
// A long message is cut to one line; a tap shows all of it.
ui.phoneStatus.addEventListener('click', () => ui.phoneStatus.classList.toggle('expanded'));

function showError(err) {
  setStatus(`Error: ${err.message ?? err}`, 'error');
  console.error(err);
}

// ---------------------------------------------------------------- editor

let writingDiagram = false;
let diagramTimer = null;

const editor = new CodeEditor(ui.editor, {
  onChange: (name, text) => {
    project.files[name] = text;
    updateEdited();
    if (name === DIAGRAM_FILE && !writingDiagram) {
      clearTimeout(diagramTimer);
      diagramTimer = setTimeout(() => applyDiagram({ typed: true }).catch(showError), 350);
    }
  },
  onRun: () => toggleRun(),
  onSave: () => {
    if (project?.kind === 'mine') saveNow({ announce: true }).catch(showError);
    else setStatus('Saved in this browser · ▾ → "Save a copy to My projects" keeps it as your own project');
  },
});

// ---- blocks projects: blocks.json -> sketch, shown in the Blocks tab

const usesBlocks = () => project?.kind === 'mine' && project.meta.editor === 'blocks';

async function loadBlocksModule() {
  blocksModule ??= await import('./blocks-editor.mjs');
  return blocksModule;
}

async function ensureBlocksEditor() {
  const mod = await loadBlocksModule();
  blocksEditor ??= new mod.BlocksEditor(ui.blocks, {
    onChange: (blocksText, code) => {
      if (!usesBlocks()) return;
      const main = project.meta.main;
      if (project.files[BLOCKS_FILE] === blocksText && project.files[main] === code) return;
      project.files[BLOCKS_FILE] = blocksText;
      project.files[main] = code;
      editor.setText(main, code);
      updateEdited();
    },
    onLaunch: () => toggleRun(),
    onTerminal: () => {
      if (phone.matches && document.body.dataset.pane !== 'circuit') {
        showPane('circuit');   // the Serial Monitor is under the circuit
        if (!ui.monitor.hidden && !ui.monitor.classList.contains('error')) return;
      }
      if (ui.monitor.hidden || ui.monitor.classList.contains('error')) showMonitor('serial');
      else hideMonitor();
    },
    onSave: () => saveNow({ announce: true }).catch(showError),
    compact: () => phone.matches,
  });
  return blocksEditor;
}

function fileOrder(files, main) {
  const rank = (n) => (n === main ? 0 : n === 'README.md' ? 1 : n === DIAGRAM_FILE ? 3 : 2);
  return Object.keys(files).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// The main sketch and diagram.json stay; other files of the user's own project can be removed.
const canDeleteFile = (name) => project.kind === 'mine' && name !== project.meta.main && name !== DIAGRAM_FILE && name !== BLOCKS_FILE;

// Tabs: blocks.json is never shown; in a blocks project the sketch is in the Code Panel instead.
function tabNames() {
  const files = fileOrder(project.files, project.meta.main)
    .filter((n) => n !== BLOCKS_FILE && !(usesBlocks() && n === project.meta.main));
  return [...(usesBlocks() ? [BLOCKS_TAB] : []), ...files, ...(projectLanguage() === 'arduino' ? [LIBRARIES_TAB] : [])];
}
const tabLabel = (name) => (name === LIBRARIES_TAB ? 'Library Manager' : name === BLOCKS_TAB ? 'Blocks' : name);

function menuButton(text, data) {
  const b = Object.assign(document.createElement('button'), { textContent: text });
  b.setAttribute('role', 'menuitem');
  Object.assign(b.dataset, data);
  return b;
}

function renderFileTabs() {
  const names = tabNames();
  ui.fileTabs.replaceChildren(...names.map((name) => {
    const tab = Object.assign(document.createElement('button'), { className: `tab${name === BLOCKS_TAB ? ' blocks-tab' : ''}` });
    tab.dataset.file = name;
    tab.setAttribute('role', 'tab');
    tab.append(Object.assign(document.createElement('span'), { className: 'tab-name', textContent: tabLabel(name) }));
    if (name !== LIBRARIES_TAB && name !== BLOCKS_TAB && canDeleteFile(name)) {
      const close = Object.assign(document.createElement('span'), { className: 'tab-close', textContent: '×', title: `Delete ${name}` });
      close.addEventListener('click', (e) => { e.stopPropagation(); deleteFile(name).catch(showError); });
      tab.append(close);
    }
    tab.addEventListener('click', () => showFile(name));
    return tab;
  }));
  // The ▾ menu lists every file too (the tab strip can be wider than the pane), then the project actions.
  const items = names.map((name) => menuButton(tabLabel(name), { file: name }));
  const sep = () => Object.assign(document.createElement('div'), { className: 'menu-sep' });
  const switchEditor = usesBlocks() ? [menuButton('Convert to text code…', { action: 'to-code' })]
    : project.kind === 'mine' && BLOCKS_FILE in project.files ? [menuButton('Switch back to blocks…', { action: 'to-blocks' })] : [];
  const actions = project.kind === 'mine'
    ? [...switchEditor, menuButton('New file…', { action: 'new-file' }), menuButton('Rename project…', { action: 'rename-project' }),
      menuButton('Duplicate project', { action: 'save-copy' }), menuButton('Delete project…', { action: 'delete-project' })]
    : [menuButton('Save a copy to My projects', { action: 'save-copy' }), menuButton('Reset all files to the original', { action: 'reset-files' })];
  ui.fileMenu.replaceChildren(...items, sep(), menuButton('New project…', { action: 'new-project' }), ...actions);
  ui.paneTabs.find((t) => t.dataset.pane === 'code').querySelector('.phone-tab-label').textContent = usesBlocks() ? 'Blocks' : 'Code';
  updateEdited();
}

ui.fileTabs.addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  e.preventDefault();
  ui.fileTabs.scrollLeft += e.deltaY;
}, { passive: false });

function showFile(name) {
  const home = usesBlocks() ? BLOCKS_TAB : project.meta.main;
  if (name === BLOCKS_TAB ? !usesBlocks() : name !== LIBRARIES_TAB && !tabNames().includes(name)) name = home;
  project.active = name;
  const libraries = name === LIBRARIES_TAB;
  const blocks = name === BLOCKS_TAB;
  ui.editor.hidden = libraries || blocks;
  ui.libraries.hidden = !libraries;
  ui.blocks.hidden = !blocks;
  applySplit();
  if (libraries) renderLibraries();
  else if (blocks) blocksEditor?.shown();
  else editor.show(name);
  for (const tab of ui.fileTabs.children) {
    const active = tab.dataset.file === name;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
    if (active) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

const isFileEdited = (name) => project.files[name] !== project.original[name];

// Examples keep edits in this browser; the user's own projects are saved to disk
// (my-projects/) shortly after each change. A dot on a tab = not saved yet.
function updateEdited() {
  if (project.kind === 'mine') {
    scheduleSave();
  } else {
    const edited = Object.keys(project.files).some(isFileEdited);
    if (edited) localStorage.setItem(editsKey(project.slug), JSON.stringify(project.files));
    else localStorage.removeItem(editsKey(project.slug));
  }
  for (const tab of ui.fileTabs.children) {
    const name = tab.dataset.file;
    if (name === LIBRARIES_TAB) continue;
    const hasDot = !!tab.querySelector('.dot');
    const edited = name === BLOCKS_TAB ? isFileEdited(BLOCKS_FILE) || isFileEdited(project.meta.main) : isFileEdited(name);
    if (edited && !hasDot) tab.querySelector('.tab-name').after(Object.assign(document.createElement('span'), { className: 'dot', title: project.kind === 'mine' ? 'Not saved yet' : 'Edited' }));
    if (!edited && hasDot) tab.querySelector('.dot').remove();
  }
}

function loadEdits(slug, original) {
  try {
    const saved = JSON.parse(localStorage.getItem(editsKey(slug)) || 'null');
    const names = Object.keys(original);
    if (!saved || Object.keys(saved).length !== names.length || !names.every((n) => typeof saved[n] === 'string')) return null;
    return saved;
  } catch {
    return null;
  }
}

// ---- saving the user's own projects

let saveTimer = null;
let savePromise = null;

function scheduleSave() {
  clearTimeout(saveTimer);
  if (project?.kind !== 'mine' || !Object.keys(project.files).some(isFileEdited)) return;
  const target = project;
  saveTimer = setTimeout(() => { if (target === project) saveNow().catch(showError); }, 700);
}

// Autosave is silent (the tab dots show what is not saved yet); Ctrl+S announces it.
async function saveNow({ announce = false } = {}) {
  clearTimeout(saveTimer);
  const target = project;
  if (target?.kind !== 'mine') return;
  await savePromise?.catch(() => {});
  const files = { ...target.files };
  const board = boardKey();
  savePromise = (async () => {
    const result = await backend.saveMine(target.slug, { files, board });
    target.original = files;
    target.meta.board = result.board;
    if (target === project) {
      updateEdited();
      if (announce) setStatus(`Saved · ${backend.where(target.slug)}`, 'ok');
    }
  })();
  return savePromise;
}

// Leaving the page with unsaved changes: send them anyway.
window.addEventListener('pagehide', () => {
  if (project?.kind !== 'mine' || !Object.keys(project.files).some(isFileEdited)) return;
  backend.saveMineOnExit(project.slug, { files: project.files, board: boardKey() });
});

// ---- Library Manager

let installedCache = null;
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
};

function renderLibraries() {
  const libs = project.meta.libraries ?? [];
  const nodes = [el('h2', { textContent: 'Library Manager' })];
  if (project.kind === 'example') {
    if (!libs.length) {
      nodes.push(el('p', { textContent: 'This project uses only the built-in Arduino libraries.' }));
    } else {
      nodes.push(el('p', { textContent: 'Libraries this project uses. Install them all with: npm run setup:arduino' }));
      nodes.push(el('ul', { className: 'lib-used' }, ...libs.map((lib) => {
        const [name, version] = lib.split('@');
        return el('li', {}, el('span', { textContent: name }), el('span', { className: 'version', textContent: version ?? '' }));
      })));
    }
  } else {
    nodes.push(el('p', { textContent: 'Every installed library can be used: just #include it in your sketch. Find more below.' }));
  }

  const filter = el('input', { className: 'lib-filter', placeholder: 'Filter installed libraries', type: 'search' });
  const list = el('ul', { className: 'lib-list' }, el('li', { className: 'muted', textContent: 'Loading…' }));
  nodes.push(el('h3', { textContent: 'Installed libraries' }), filter, list);

  const search = el('input', { className: 'lib-filter', placeholder: 'Search the Arduino library index (e.g. "Adafruit NeoPixel")', type: 'search' });
  const results = el('ul', { className: 'lib-list' });
  if (isStatic) {
    nodes.push(el('h3', { textContent: 'Add a library' }),
      el('p', { className: 'muted', textContent: compileUrl ? 'Adding libraries needs the local version of the simulator (npm start in rel-simulator/). Online, sketches can use the libraries listed here.' : 'Adding libraries needs the local version of the simulator (npm start in rel-simulator/). This online demo lists the libraries the local version comes with.' }));
  } else {
    nodes.push(
      el('h3', { textContent: 'Add a library' }),
      el('p', { className: 'muted', textContent: 'Installing downloads the library from the Arduino library index (needs internet). Searching uses the index saved on this computer.' }),
      search, results,
    );
  }
  ui.libraries.replaceChildren(...nodes);

  const showInstalled = () => {
    const q = filter.value.trim().toLowerCase();
    const shown = (installedCache ?? []).filter((l) => !q || `${l.name} ${l.sentence} ${l.includes.join(' ')}`.toLowerCase().includes(q));
    list.replaceChildren(...shown.map((l) => el('li', {},
      el('div', {},
        el('div', { className: 'lib-name', textContent: l.name }),
        el('div', { className: 'lib-sentence', textContent: l.sentence ?? '' }),
        l.includes.length ? el('code', { textContent: l.includes.map((h) => `#include <${h}>`).join('  ') }) : null),
      el('span', { className: 'version', textContent: l.version }))));
    if (!shown.length) list.replaceChildren(el('li', { className: 'muted', textContent: installedCache ? 'No match.' : 'Loading…' }));
  };
  const loadInstalled = async (force) => {
    if (!installedCache || force) installedCache = await backend.libraries();
    showInstalled();
  };
  loadInstalled().catch((err) => list.replaceChildren(el('li', { className: 'muted', textContent: `Could not list libraries: ${err.message}` })));
  filter.addEventListener('input', showInstalled);

  let searchTimer = null;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const q = search.value.trim();
      if (q.length < 2) { results.replaceChildren(); return; }
      results.replaceChildren(el('li', { className: 'muted', textContent: 'Searching…' }));
      try {
        const found = await backend.searchLibraries(q);
        if (search.value.trim() !== q) return;
        const have = new Map((installedCache ?? []).map((l) => [l.name, l.version]));
        results.replaceChildren(...found.map((l) => {
          const button = el('button', { className: 'lib-install', textContent: have.get(l.name) === l.version ? 'Installed' : have.has(l.name) ? `Update to ${l.version}` : `Install ${l.version}` });
          button.disabled = have.get(l.name) === l.version;
          button.addEventListener('click', async () => {
            button.disabled = true;
            button.textContent = 'Installing…';
            try {
              await backend.installLibrary(l.name, l.version);
              button.textContent = 'Installed';
              setStatus(`Installed ${l.name} ${l.version}`, 'ok');
              await loadInstalled(true);
            } catch (err) {
              button.disabled = false;
              button.textContent = 'Retry install';
              setStatus(`Install failed: ${err.message}`, 'error');
            }
          });
          return el('li', {},
            el('div', {}, el('div', { className: 'lib-name', textContent: `${l.name}` }), el('div', { className: 'lib-sentence', textContent: `${l.author ? `by ${l.author} · ` : ''}${l.sentence ?? ''}` })),
            button);
        }));
        if (!found.length) results.replaceChildren(el('li', { className: 'muted', textContent: 'Nothing found.' }));
      } catch (err) {
        results.replaceChildren(el('li', { className: 'muted', textContent: `Search failed: ${err.message}` }));
      }
    }, 350);
  });
}

// ---------------------------------------------------------------- projects

async function init() {
  [projects, mine] = await Promise.all([backend.listProjects(), backend.listMine().catch(() => [])]);
  renderProjectSelect();
  ui.select.addEventListener('change', () => {
    if (ui.select.value === NEW_PROJECT) {
      ui.select.value = project?.key ?? '';
      newProject().catch(showError);
      return;
    }
    location.hash = ui.select.value;
  });
  window.addEventListener('hashchange', () => openFromHash().catch(showError));
  await openFromHash();
}

function renderProjectSelect() {
  const mineGroup = Object.assign(document.createElement('optgroup'), { label: 'My projects' });
  mineGroup.append(...mine.map((p) => new Option(p.name, projectKey('mine', p.slug))));
  const examples = Object.assign(document.createElement('optgroup'), { label: 'Examples' });
  examples.append(...projects.map((p) => new Option(p.name, p.slug)));
  ui.select.replaceChildren(new Option('＋ New project…', NEW_PROJECT), ...(mine.length ? [mineGroup] : []), examples);
  if (project) ui.select.value = project.key;
}

function targetFromHash() {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash.startsWith('my/') && mine.some((p) => p.slug === hash.slice(3))) return { kind: 'mine', slug: hash.slice(3) };
  if (projects.some((p) => p.slug === hash)) return { kind: 'example', slug: hash };
  return projects[0] ? { kind: 'example', slug: projects[0].slug } : null;
}

async function openFromHash() {
  const target = targetFromHash();
  if (target) await openProject(target.kind, target.slug);
}

async function openProject(kind, slug, { force = false } = {}) {
  const key = projectKey(kind, slug);
  if (!slug || (!force && project?.key === key)) return;
  if (project?.kind === 'mine' && Object.keys(project.files).some(isFileEdited)) await saveNow().catch(showError);
  const token = ++loadToken;
  stopSimulation();
  setStatus('Loading…');
  const data = await (kind === 'mine' ? backend.loadMine(slug) : backend.loadProject(slug));
  if (token !== loadToken) return;
  const original = { ...data.files, [DIAGRAM_FILE]: data.diagram };
  const files = kind === 'example' ? loadEdits(slug, original) ?? { ...original } : { ...original };
  project = { kind, slug, key, meta: data.meta, original, files, active: data.meta.main };
  if (usesBlocks()) {
    const blocks = await ensureBlocksEditor();
    if (token !== loadToken) return;
    project.active = BLOCKS_TAB;
    editor.load(project.files);
    blocks.load(project.files[BLOCKS_FILE], project.meta.board);
  }
  if (location.hash.slice(1) !== key) history.replaceState(null, '', `#${key}`);
  ui.select.value = key;
  document.title = `${data.meta.name} · REL Simulator`;
  editor.load(project.files);
  renderFileTabs();
  showFile(project.active);
  renderDescription();
  ui.serial.textContent = '';
  hideMonitor();
  selection = null;
  renderProps();
  view.auto = true;
  resetCircuitHistory();
  await applyDiagram();
  if (token !== loadToken) return;
  setStatus(isStatic && kind === 'mine' ? (compileUrl ? 'Ready (online version: your projects are saved in this browser)' : 'Ready (online demo: saved in this browser; changed code runs only in the local version)')
    : usesBlocks() ? `Ready: drag blocks from the categories, add parts with ＋, then press ${phone.matches ? 'Run' : 'Launch'}`
      : kind === 'mine' ? 'Ready: add parts with ＋, wire them, write code, press ▶' : 'Ready: press ▶ to start');
}

async function refreshMine() {
  mine = await backend.listMine();
  renderProjectSelect();
}

async function createAndOpen(body) {
  const { slug } = await backend.createMine(body);
  await refreshMine();
  // pushState: a new history entry without a hashchange (which would open the project a second time).
  history.pushState(null, '', `#${projectKey('mine', slug)}`);
  await openProject('mine', slug);
  return slug;
}

// ＋ New project: a name and a board; starts with the board and an empty sketch.
async function newProject() {
  const name = el('input', { className: 'field', value: `My project ${mine.length + 1}`, maxLength: 80 });
  const radios = (group, options) => el('div', { className: 'board-choice' }, ...options.map(([key, label], i) => {
    const input = el('input', { type: 'radio', name: group, value: key, checked: i === 0 });
    return el('label', {}, input, el('span', { textContent: label }));
  }));
  const boards = radios('board', Object.entries(BOARD_NAMES));
  const editors = radios('editor', [['blocks', 'Blocks (drag and drop)'], ['code', 'Code (Arduino C++)']]);
  const hint = el('p', { className: 'muted' });
  const pico = () => boards.querySelector('input:checked')?.value === 'pico';
  const updateHint = () => {
    // The Pico runs MicroPython: no blocks for it yet, and the code is Python.
    const blocks = editors.querySelector('input[value="blocks"]');
    const code = editors.querySelector('input[value="code"]');
    blocks.disabled = pico();
    if (pico()) code.checked = true;
    code.nextElementSibling.textContent = pico() ? 'Code (MicroPython)' : 'Code (Arduino C++)';
    if (pico()) {
      hint.textContent = `You get the Pico and a main.py that blinks its LED. Add parts with ＋, ${coarse.matches ? 'tap' : 'click'} two pins to wire them, then press ▶: MicroPython runs it straight away, nothing is compiled.`;
      return;
    }
    hint.textContent = editors.querySelector('input:checked').value === 'blocks'
      ? `You get the board and a "when Arduino starts / repeat forever" block that blinks pin 13. Drag blocks from the categories, add parts with ＋, then press ${phone.matches ? 'Run' : 'Launch'}.`
      : `You get an empty sketch and the board. Add parts with ＋, ${coarse.matches ? 'tap' : 'click'} two pins to wire them, then press ▶.`;
  };
  editors.addEventListener('change', updateHint);
  boards.addEventListener('change', updateHint);
  updateHint();
  const ok = await openDialog({
    title: 'New project',
    body: [el('label', { className: 'field-label', textContent: 'Name' }), name, el('div', { className: 'field-label', textContent: 'Program with' }), editors,
      el('div', { className: 'field-label', textContent: 'Board' }), boards, hint],
    ok: 'Create',
    focus: name,
  });
  if (!ok) return;
  const board = boards.querySelector('input:checked')?.value ?? 'uno';
  const choice = editors.querySelector('input:checked')?.value ?? 'blocks';
  const files = { [DIAGRAM_FILE]: formatDiagram(newDiagram(board)) };
  if (board === 'pico') {
    files['main.py'] = newSketch('micropython');
    await createAndOpen({ name: name.value, board, editor: 'code', files });
    if (phone.matches) showPane('code');
    return;
  }
  if (choice === 'blocks') {
    const mod = await loadBlocksModule();
    const state = mod.starterBlocks();
    Object.assign(files, { 'sketch.ino': mod.codeFor(state), [BLOCKS_FILE]: mod.stateText(state) });
  } else {
    files['sketch.ino'] = newSketch();
  }
  await createAndOpen({ name: name.value, board, editor: choice, files });
  if (phone.matches) showPane('code');   // a new project starts at its blocks or sketch
}

// Blocks -> text: keep the code made from the blocks and edit it by hand from now on.
async function convertToCode() {
  const ok = await openDialog({
    title: 'Convert to text code?',
    body: [el('p', { textContent: 'You keep the Arduino code made from your blocks and write the code yourself from now on.' }),
      el('p', { className: 'muted', textContent: 'The blocks stay saved in blocks.json: ▾ → "Switch back to blocks" returns to them, but that replaces the code with the blocks\' code again.' })],
    ok: 'Convert',
  });
  if (!ok) return;
  blocksEditor?.flush();
  await setEditor('code');
  showFile(project.meta.main);
  setStatus('Converted: the code is yours to edit now', 'ok');
}

async function switchToBlocks() {
  const ok = await openDialog({
    title: 'Switch back to blocks?',
    body: [el('p', { textContent: 'The sketch is made from the saved blocks again. Changes you made to the code since converting are replaced.' })],
    ok: 'Switch to blocks', danger: true,
  });
  if (!ok) return;
  const blocks = await ensureBlocksEditor();
  project.meta.editor = 'blocks';
  blocks.load(project.files[BLOCKS_FILE], boardKey());
  await setEditor('blocks');
  showFile(BLOCKS_TAB);
  setStatus('Back to blocks', 'ok');
}

async function setEditor(choice) {
  clearTimeout(saveTimer);
  await savePromise?.catch(() => {});
  await backend.saveMine(project.slug, { files: project.files, board: boardKey(), editor: choice });
  project.meta.editor = choice;
  project.original = { ...project.files };
  editor.load(project.files);
  renderFileTabs();
  renderDescription();
  await refreshMine();
}

async function saveCopy() {
  blocksEditor?.flush();
  const sources = Object.fromEntries(Object.entries(project.files).filter(([n]) => SOURCE_FILE.test(n) || n === 'README.md' || n === DIAGRAM_FILE || n === BLOCKS_FILE));
  const from = project;
  const name = from.kind === 'mine' ? `${from.meta.name} (copy)` : from.meta.name;
  await createAndOpen({
    name, board: boardKey(), files: sources, editor: from.meta.editor === 'blocks' ? 'blocks' : 'code', from: from.kind === 'example' ? from.slug : undefined,
  });
  const missing = from.meta.localLibraries || from.meta.sdcard ? ' (the example\'s own libraries/ and SD card files are not copied)' : '';
  setStatus(`Saved as your own project in ${backend.where(project.slug)}${missing}`, 'ok');
}

async function newFile() {
  // The simulated Pico runs main.py only (other .py modules are not copied to it yet).
  const python = projectLanguage() === 'micropython';
  const name = el('input', { className: 'field', value: python ? 'README.md' : 'helpers.h', maxLength: 64 });
  const ok = await openDialog({
    title: 'New file', ok: 'Add',
    body: [el('label', { className: 'field-label', textContent: python ? 'File name (README.md: the Pico runs main.py only)' : 'File name (.h, .cpp, .c or README.md)' }), name],
    focus: name,
  });
  if (!ok) return;
  const file = name.value.trim();
  const valid = python ? /^README\.md$/ : /^([A-Za-z0-9_][A-Za-z0-9_.-]{0,63}\.(h|hpp|c|cpp)|README\.md)$/;
  if (!valid.test(file)) { setStatus(`"${file}" is not a valid file name`, 'error'); return; }
  if (file in project.files) { showFile(file); return; }
  const guard = file.replace(/\W/g, '_').toUpperCase();
  project.files[file] = file.endsWith('.h') || file.endsWith('.hpp') ? `#pragma once\n\n// ${guard}\n` : file === 'README.md' ? `# ${project.meta.name}\n` : `#include <Arduino.h>\n`;
  editor.load(project.files);
  renderFileTabs();
  showFile(file);
  updateEdited();
}

async function deleteFile(name) {
  const ok = await openDialog({ title: `Delete ${name}?`, body: [el('p', { textContent: 'The file is removed from this project.' })], ok: 'Delete', danger: true });
  if (!ok) return;
  delete project.files[name];
  editor.load(project.files);
  renderFileTabs();
  showFile(project.active === name ? project.meta.main : project.active);
  updateEdited();
  await saveNow();
}

async function renameProject() {
  const name = el('input', { className: 'field', value: project.meta.name, maxLength: 80 });
  const ok = await openDialog({ title: 'Rename project', body: [el('label', { className: 'field-label', textContent: 'Name' }), name], ok: 'Rename', focus: name });
  if (!ok) return;
  const out = await backend.saveMine(project.slug, { files: project.files, name: name.value, board: boardKey() });
  project.meta.name = out.name;
  project.original = { ...project.files };
  document.title = `${out.name} · REL Simulator`;
  await refreshMine();
  renderDescription();
  updateEdited();
  setStatus(`Renamed to ${out.name}`, 'ok');
}

async function deleteProject() {
  const ok = await openDialog({
    title: `Delete "${project.meta.name}"?`,
    body: [el('p', { textContent: backend.trashNote })],
    ok: 'Delete', danger: true,
  });
  if (!ok) return;
  clearTimeout(saveTimer);
  await backend.deleteMine(project.slug);
  const name = project.meta.name;
  await refreshMine();
  project = null;
  history.replaceState(null, '', `#${projects[0]?.slug ?? ''}`);
  await openFromHash();
  setStatus(`Deleted ${name}`, 'ok');
}

// ---- in-page dialog (no browser pop-ups)

function openDialog({ title, body = [], ok = 'OK', cancel = 'Cancel', danger = false, focus }) {
  return new Promise((resolve) => {
    const form = el('form', { method: 'dialog', className: 'dialog-form' });
    const okButton = el('button', { type: 'submit', className: `primary${danger ? ' danger' : ''}`, textContent: ok, value: 'ok' });
    const cancelButton = el('button', { type: 'button', textContent: cancel });
    form.append(el('h2', { textContent: title }), ...body, el('div', { className: 'dialog-actions' }, cancelButton, okButton));
    ui.dialog.replaceChildren(form);
    const done = (result) => {
      ui.dialog.removeEventListener('close', onClose);
      if (ui.dialog.open) ui.dialog.close();
      resolve(result);
    };
    const onClose = () => done(ui.dialog.returnValue === 'ok');
    ui.dialog.returnValue = '';
    ui.dialog.addEventListener('close', onClose);
    cancelButton.addEventListener('click', () => done(false));
    form.addEventListener('submit', (e) => { e.preventDefault(); done(true); });
    ui.dialog.showModal();
    // On touch screens, focusing the text field would cover the dialog with the keyboard.
    if (focus && !coarse.matches) { focus.focus(); focus.select?.(); } else okButton.focus();
  });
}

function renderDescription() {
  const { meta } = project;
  ui.serialInput.placeholder = projectLanguage() === 'micropython'
    ? 'Type here and press Enter to send to the Pico (Ctrl+C stops the program)' : 'Type here and press Enter to send to the Arduino';
  const nodes = [el('h1', { textContent: meta.name })];
  if (project.kind === 'mine') {
    nodes.push(el('p', { className: 'byline', textContent: 'Your project' }));
    const facts = el('dl', { className: 'facts' });
    const fact = (label, value) => facts.append(el('dt', { textContent: label }), el('dd', {}, value));
    fact('Board', BOARD_NAMES[boardKey()] ?? meta.board);
    fact('Programmed with', usesBlocks() ? 'Blocks (the code is made from blocks.json)' : projectLanguage() === 'micropython' ? `Code (${PICO_FIRMWARE.version}, main.py)` : 'Code (Arduino C++)');
    fact('Saved in', `${backend.where(project.slug)} (saved automatically)`);
    if (meta.copiedFrom) fact('Started from', projects.find((p) => p.slug === meta.copiedFrom)?.name ?? meta.copiedFrom);
    if (meta.created) fact('Created', new Date(meta.created).toLocaleString());
    nodes.push(facts);
    if (usesBlocks()) {
      nodes.push(el('h2', { textContent: 'How to program with blocks' }));
      nodes.push(el('ul', {},
        el('li', { textContent: 'Click a category on the left (Arduino, Pins, Control…) and drag a block into "when Arduino starts" (runs once) or "repeat forever" (runs again and again).' }),
        el('li', { textContent: 'Blocks snap together top to bottom; round and pointed blocks fit into the holes of other blocks. Drag a block back to the categories to delete it.' }),
        el('li', { textContent: 'The Code Panel on the right shows the Arduino code made from your blocks. ▾ → "Convert to text code" lets you continue in C++.' }),
        el('li', { textContent: 'Press Launch (Ctrl+Enter) to compile and run. Terminal shows what "print" blocks write.' }),
        el('li', { textContent: 'Pin blocks set the pin up by themselves: a button goes between its pin and GND, an LED from its pin (long leg) to GND.' })));
    }
    nodes.push(el('h2', { textContent: 'How to build a circuit' }));
    nodes.push(el('ul', {},
      el('li', { textContent: '＋ opens the parts list: click a part (or drag it onto the canvas). Adding a board replaces the current one.' }),
      el('li', { textContent: 'Wire: click a pin, then another pin. Esc cancels. Click a wire or part to select it; Delete removes it, R rotates a part.' }),
      el('li', { textContent: 'Select a part to change its properties (LED colour, resistor value, sensor values…) in the panel at the top left.' }),
      el('li', {
        textContent: phone.matches ? 'Write your code in the Code view and press Run. Compile errors and Serial output show below the circuit.'
          : 'Write your code on the left and press ▶ (Ctrl+Enter). Compile errors and Serial output show below the circuit.',
      }),
      el('li', { textContent: 'While it runs: click buttons, turn knobs, and click sensors (light, temperature, distance, motion…) to change what they measure.' }),
      projectLanguage() === 'micropython'
        ? el('li', { textContent: 'The Pico runs MicroPython: main.py starts when you press ▶, then the Serial Monitor is MicroPython\'s prompt (>>>). Ctrl+C in the input box stops a running program.' })
        : el('li', { textContent: 'Any installed Arduino library can be #included; the Library Manager tab lists them and can add more.' })));
    if (project.files['README.md']) nodes.push(el('hr'), renderMarkdown(project.files['README.md']));
    ui.description.replaceChildren(...nodes);
    return;
  }
  nodes.push(el('p', {
    className: 'byline',
    textContent: [meta.author && `by ${meta.author}`, meta.license && meta.license !== 'UNLICENSED' && `${meta.license} License`].filter(Boolean).join(' · '),
  }));
  if (meta.description) nodes.push(el('p', { textContent: meta.description }));
  const facts = el('dl', { className: 'facts' });
  const fact = (label, value) => {
    if (!value) return;
    facts.append(el('dt', { textContent: label }), el('dd', {}, value));
  };
  fact('Board', BOARD_NAMES[meta.board] ?? meta.board);
  fact('Libraries', (meta.libraries ?? []).join(', ') || 'built-in only');
  if (meta.source) {
    fact('Source', el('a', { href: meta.source, textContent: meta.source.replace(/^https:\/\//, ''), target: '_blank', rel: 'noopener noreferrer' }));
  }
  fact('Origin', meta.sourceNote);
  fact('Changes', (meta.patches ?? []).join(' '));
  fact('Bundled', meta.bundled);
  fact('How to use', meta.controls);
  nodes.push(facts);
  if (project.files['README.md']) {
    nodes.push(el('hr'));
    nodes.push(renderMarkdown(project.files['README.md']));
  }
  ui.description.replaceChildren(...nodes);
}

for (const tab of document.querySelectorAll('.right .tab')) {
  tab.addEventListener('click', () => {
    const which = tab.dataset.view;
    for (const t of document.querySelectorAll('.right .tab')) {
      t.classList.toggle('active', t === tab);
      t.setAttribute('aria-selected', String(t === tab));
    }
    if (which === 'description') renderDescription();
    ui.simView.hidden = which !== 'simulation';
    ui.description.hidden = which !== 'description';
  });
}

// ---------------------------------------------------------------- menus

function closeMenus(except) {
  for (const menu of [ui.fileMenu, ui.addMenu, ui.moreMenu]) if (menu !== except) menu.hidden = true;
}

function toggleMenu(menu) {
  const open = menu.hidden;
  closeMenus(menu);
  menu.hidden = !open;
  if (menu === ui.moreMenu && open) placeUnder(menu, ui.more);
  if (menu === ui.addMenu && open) {
    ui.partsSearch.value = '';
    renderPalette();
    if (!coarse.matches) ui.partsSearch.focus();   // a touch keyboard would hide the list
  }
}

// Under its button, inside the canvas (Pause and Reset move the buttons along while a simulation runs).
function placeUnder(menu, button) {
  const room = ui.canvas.clientWidth - button.parentElement.offsetLeft - menu.offsetWidth - 8;
  menu.style.left = `${Math.max(0, Math.min(button.offsetLeft, room))}px`;
}

document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest?.('.menu, #add, #more, #file-menu-button')) closeMenus();
});

ui.fileMenuButton.addEventListener('click', () => toggleMenu(ui.fileMenu));
ui.fileMenu.addEventListener('click', async (e) => {
  const fileItem = e.target.closest('[data-file]');
  if (fileItem) { closeMenus(); showFile(fileItem.dataset.file); return; }
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  closeMenus();
  try {
    if (action === 'reset-files') await resetFiles();
    else if (action === 'new-project') await newProject();
    else if (action === 'save-copy') await saveCopy();
    else if (action === 'new-file') await newFile();
    else if (action === 'rename-project') await renameProject();
    else if (action === 'delete-project') await deleteProject();
    else if (action === 'to-code') await convertToCode();
    else if (action === 'to-blocks') await switchToBlocks();
  } catch (err) {
    showError(err);
  }
});

async function resetFiles() {
  stopSimulation();
  project.files = { ...project.original };
  editor.load(project.files);
  renderFileTabs();
  showFile(project.active);
  updateEdited();
  view.auto = true;
  resetCircuitHistory();
  await applyDiagram();
  setStatus('Files reset to the original');
}

// ---- parts palette (＋): search, categories; click a part or drag it onto the canvas

function renderPalette() {
  const q = ui.partsSearch.value.trim().toLowerCase();
  const nodes = [];
  for (const category of CATEGORIES) {
    const items = CATALOG.map((item, index) => ({ item, index }))
      .filter(({ item }) => item.category === category)
      .filter(({ item }) => !q || `${item.label} ${item.keywords ?? ''} ${item.type} ${category}`.toLowerCase().includes(q));
    if (!items.length) continue;
    nodes.push(el('div', { className: 'menu-label', textContent: category }));
    for (const { item, index } of items) {
      const b = el('button', { textContent: item.label, draggable: true, title: item.board ? 'Replace the board (wires to pins it also has are kept)' : 'Click to add, or drag onto the canvas' });
      b.setAttribute('role', 'menuitem');
      b.dataset.index = String(index);
      nodes.push(b);
    }
  }
  if (!nodes.length) nodes.push(el('div', { className: 'menu-empty', textContent: 'No part matches.' }));
  ui.partsList.replaceChildren(...nodes);
}

ui.partsSearch.addEventListener('input', renderPalette);
ui.partsSearch.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const first = ui.partsList.querySelector('button[data-index]');
  if (first) first.click();
});
ui.add.addEventListener('click', () => toggleMenu(ui.addMenu));
ui.addMenu.addEventListener('click', (e) => {
  const button = e.target.closest('button[data-index]');
  if (!button) return;
  closeMenus();
  addPart(CATALOG[Number(button.dataset.index)]).catch(showError);
});
ui.addMenu.addEventListener('dragstart', (e) => {
  const button = e.target.closest?.('button[data-index]');
  if (!button) return;
  e.dataTransfer.setData('application/x-rel-part', button.dataset.index);
  e.dataTransfer.effectAllowed = 'copy';
  requestAnimationFrame(() => closeMenus());
});
ui.canvas.addEventListener('dragover', (e) => {
  if (!e.dataTransfer.types.includes('application/x-rel-part')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
ui.canvas.addEventListener('drop', (e) => {
  const index = e.dataTransfer.getData('application/x-rel-part');
  if (index === '') return;
  e.preventDefault();
  addPart(CATALOG[Number(index)], toWorld(e)).catch(showError);
});

ui.more.addEventListener('click', () => toggleMenu(ui.moreMenu));
ui.moreMenu.addEventListener('click', (e) => {
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  closeMenus();
  if (action === 'serial') {
    if (ui.monitor.hidden || ui.monitor.classList.contains('error')) showMonitor('serial');
    else hideMonitor();
  } else if (action === 'sound') {
    sound.toggle();
  } else if (action === 'fit') {
    view.auto = true;
    fitView();
  } else if (action === 'restart') {
    stopSimulation();
    run();
  } else if (action === 'new-project') {
    newProject().catch(showError);
  } else if (action === 'features') {
    window.open('features.html', '_blank', 'noopener');
  }
});

// ---------------------------------------------------------------- pane divider

// Code and blocks each keep their own split: blocks start with a wider left pane.
const splitKey = () => (project?.active === BLOCKS_TAB ? 'rel-simulator:split-blocks' : 'rel-simulator:split');
function applySplit() {
  const saved = Number(localStorage.getItem(splitKey()));
  const fraction = saved > 0.15 && saved < 0.85 ? saved : project?.active === BLOCKS_TAB ? 0.6 : 0;
  ui.left.style.width = fraction ? `${fraction * 100}%` : '';
}

{
  applySplit();
  ui.divider.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ui.divider.classList.add('dragging');
    const total = ui.left.parentElement.clientWidth;
    const move = (ev) => {
      const fraction = Math.min(0.8, Math.max(0.2, (ev.clientX - ui.left.getBoundingClientRect().left) / total));
      ui.left.style.width = `${fraction * 100}%`;
    };
    const up = () => {
      ui.divider.classList.remove('dragging');
      window.removeEventListener('pointermove', move);
      localStorage.setItem(splitKey(), String(ui.left.offsetWidth / total));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  });
}

// ---------------------------------------------------------------- diagram

// Problems shown under the circuit: diagram.json warnings (strings) and the wiring check's
// issues ({level, text, pins}), errors first. Errors and warnings also mark their pins.
let pinIssues = new Map();   // 'part:pin' → { level, texts }
const ISSUE_ORDER = { error: 0, warning: 1, tip: 2 };

function renderWarnings(items) {
  const issues = items
    .map((w) => (typeof w === 'string' ? { level: 'warning', text: w, pins: [] } : w))
    .sort((a, b) => ISSUE_ORDER[a.level] - ISSUE_ORDER[b.level]);
  ui.warnings.replaceChildren(...issues.map((i) => Object.assign(document.createElement('li'), { textContent: i.text, className: i.level })));
  pinIssues = new Map();
  for (const issue of issues) {
    if (issue.level === 'tip') continue;
    for (const endpoint of issue.pins) {
      const mark = pinIssues.get(endpoint) ?? { level: issue.level, texts: [] };
      if (issue.level === 'error') mark.level = 'error';
      mark.texts.push(issue.text);
      pinIssues.set(endpoint, mark);
    }
  }
  markPins();
}

// Red (error) or amber (warning) pins; hovering one shows what is wrong with it.
function markPins() {
  for (const c of ui.pins.querySelectorAll('circle')) {
    const mark = pinIssues.get(c.dataset.endpoint);
    c.classList.toggle('issue-error', mark?.level === 'error');
    c.classList.toggle('issue-warning', mark?.level === 'warning');
    const title = c.querySelector('title');
    if (title) title.textContent = mark ? `${c.dataset.endpoint}\n${mark.texts.join('\n')}` : c.dataset.endpoint;
  }
}

// The wiring check never stops the page: if it fails, it reports nothing.
function wiringIssues(d) {
  try {
    return d ? checkWiring(d) : [];
  } catch (err) {
    console.error('Wiring check failed:', err);
    return [];
  }
}

// Run refuses a circuit with wiring errors (a short circuit, a chip's supply reversed).
const WIRING_BLOCKED = "Can't run until the wiring is fixed";
function blockedStatus(errors) {
  return errors.length === 1 ? `${WIRING_BLOCKED}: ${errors[0].text}`
    : `${WIRING_BLOCKED}: ${errors.length} problems, shown in red under the circuit`;
}

// After a circuit change, a "can't run" status follows the wiring (instead of naming a fixed problem).
function refreshBlockedStatus(items) {
  if (!ui.status.textContent.startsWith(WIRING_BLOCKED)) return;
  const errors = items.filter((i) => i.level === 'error');
  if (errors.length) setStatus(blockedStatus(errors), 'error');
  else setStatus('Wiring fixed: you can run it now', 'ok');
}

function diagramWarnings() {
  if (!diagram) return [];
  let warnings;
  try {
    ({ warnings } = parseDiagram(diagram));
  } catch (err) {
    return [`diagram.json could not be read: ${err.message}`];
  }
  warnings = [...warnings, ...wiringIssues(diagram)];
  if (sim) warnings = [...warnings, 'The circuit changed: restart the simulation to use it.'];
  return warnings;
}

async function applyDiagram({ typed = false } = {}) {
  if (typed && circuitHistory.record(project.files[DIAGRAM_FILE], { typed: true })) updateHistoryButtons();
  try {
    diagram = JSON.parse(project.files[DIAGRAM_FILE]);
    if (!Array.isArray(diagram.parts)) diagram.parts = [];
    if (!Array.isArray(diagram.connections)) diagram.connections = [];
  } catch (err) {
    diagram = null;
    renderWarnings([`diagram.json is not valid JSON: ${err.message}`]);
    return;
  }
  const items = diagramWarnings();
  renderWarnings(items);
  refreshBlockedStatus(items);
  if (usesBlocks()) blocksEditor?.setBoard(boardKey());
  await renderCircuit();
}

// One line per part and per connection, like a hand-written diagram.json.
function formatDiagram(d) {
  const line = (item) => JSON.stringify(item, null, 1).replace(/\n\s*/g, ' ');
  const lines = ['{'];
  const keys = Object.keys(d);
  keys.forEach((key, i) => {
    const comma = i < keys.length - 1 ? ',' : '';
    if (Array.isArray(d[key]) && (key === 'parts' || key === 'connections')) {
      lines.push(`  "${key}": [`);
      d[key].forEach((item, j) => lines.push(`    ${line(item)}${j < d[key].length - 1 ? ',' : ''}`));
      lines.push(`  ]${comma}`);
    } else {
      lines.push(`  "${key}": ${JSON.stringify(d[key])}${comma}`);
    }
  });
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

// Canvas edits write diagram.json back (without re-reading it). Each is one undo step;
// amend folds a second write of the same action (a new part moved to a free spot) into it.
function commitDiagram({ amend = false } = {}) {
  const text = formatDiagram(diagram);
  if (circuitHistory.record(text, { amend })) updateHistoryButtons();
  project.files[DIAGRAM_FILE] = text;
  writingDiagram = true;
  editor.setText(DIAGRAM_FILE, text);
  writingDiagram = false;
  updateEdited();
  const items = diagramWarnings();
  renderWarnings(items);
  refreshBlockedStatus(items);
}

// ---- undo / redo for the circuit (canvas changes and edits typed into diagram.json)

const circuitHistory = new CircuitHistory();
let historyQueue = Promise.resolve();

function resetCircuitHistory() {
  circuitHistory.reset(project.files[DIAGRAM_FILE]);
  updateHistoryButtons();
}

function updateHistoryButtons() {
  const { past, future, current } = circuitHistory;
  ui.undo.disabled = !past.length;
  ui.redo.disabled = !future.length;
  ui.undo.title = past.length ? `Undo: ${describeChange(past.at(-1), current)} (Ctrl+Z)` : 'Undo (Ctrl+Z)';
  ui.redo.title = future.length ? `Redo: ${describeChange(current, future.at(-1))} (Ctrl+Y)` : 'Redo (Ctrl+Y)';
}

// Steps run one after another, so holding Ctrl+Z walks back through the history.
function stepCircuit(redo) {
  historyQueue = historyQueue.then(() => applyStep(redo)).catch(showError);
  return historyQueue;
}

async function applyStep(redo) {
  if (!project) return;
  if (sim || ui.run.classList.contains('busy')) { setStatus('Stop the simulation to undo or redo circuit changes'); return; }
  // diagram.json typed but not applied yet: that is the latest change.
  clearTimeout(diagramTimer);
  circuitHistory.record(project.files[DIAGRAM_FILE], { typed: true });
  const step = redo ? circuitHistory.redo() : circuitHistory.undo();
  updateHistoryButtons();
  if (!step) { setStatus(redo ? 'Nothing to redo' : 'Nothing to undo'); return; }
  if (wiringFrom) cancelWire();
  project.files[DIAGRAM_FILE] = step.text;
  writingDiagram = true;
  editor.setText(DIAGRAM_FILE, step.text);
  writingDiagram = false;
  updateEdited();
  const keep = selection?.kind === 'part' ? selection.id : null;
  selection = null;
  await applyDiagram();
  if (keep && diagram?.parts.some((p) => p.id === keep)) select({ kind: 'part', id: keep });
  else renderProps();
  setStatus(`${redo ? 'Redone' : 'Undone'}: ${describeChange(step.before, step.after)}`);
}

ui.undo.addEventListener('click', () => stepCircuit(false));
ui.redo.addEventListener('click', () => stepCircuit(true));

async function renderCircuit() {
  partEls.clear();
  const nodes = [];
  for (const part of diagram?.parts ?? []) {
    if (!part || typeof part !== 'object' || typeof part.id !== 'string') continue;
    const tag = TAGS[part.type] ?? part.type;
    let el;
    if (typeof tag === 'string' && /^(wokwi|rel)-/.test(tag) && customElements.get(tag)) {
      el = document.createElement(tag);
      for (const [key, value] of Object.entries(part.attrs ?? {})) el.setAttribute(key, String(value));
    } else {
      el = Object.assign(document.createElement('div'), { className: 'placeholder-part', textContent: String(part.type) });
    }
    el.dataset.partId = part.id;
    el.style.left = `${Number(part.left) || 0}px`;
    el.style.top = `${Number(part.top) || 0}px`;
    setRotation(el, part.rotate);
    attachInput(el, part);
    partEls.set(part.id, el);
    nodes.push(el);
  }
  ui.parts.replaceChildren(...nodes);
  await Promise.all(nodes.map((el) => el.updateComplete).filter(Boolean));
  renderWires();
  renderPins();
  markSelection();
  if (view.auto) fitView();
  if (sim) renderFrame();
}

// A part's "rotate" (degrees, clockwise) turns it about its centre, as in Wokwi diagrams.
function setRotation(el, degrees) {
  const rot = ((Math.round((Number(degrees) || 0) * 100) / 100 % 360) + 360) % 360;
  el.dataset.rotate = String(rot);
  el.style.transform = rot ? `rotate(${rot}deg)` : '';
}

const isSquare = (rot) => rot % 90 === 0;

// Rotate a vector (dx, dy) by the part's angle.
function turn(el, dx, dy) {
  const rot = Number(el.dataset.rotate) || 0;
  switch (rot) {
    case 0: return { x: dx, y: dy };
    case 90: return { x: -dy, y: dx };
    case 180: return { x: -dx, y: -dy };
    case 270: return { x: dy, y: -dx };
    default: {
      const r = (rot * Math.PI) / 180;
      const c = Math.cos(r);
      const s = Math.sin(r);
      return { x: dx * c - dy * s, y: dx * s + dy * c };
    }
  }
}

// Where a point of a part (in its own unrotated pixels) lands on the canvas.
function partPoint(el, px, py) {
  const x = parseFloat(el.style.left);
  const y = parseFloat(el.style.top);
  const cx = el.offsetWidth / 2;
  const cy = el.offsetHeight / 2;
  const d = turn(el, px - cx, py - cy);
  return { x: x + cx + d.x, y: y + cy + d.y };
}

// The canvas rectangle a part covers (after rotation).
function partBox(el) {
  const x = parseFloat(el.style.left);
  const y = parseFloat(el.style.top);
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const rot = Number(el.dataset.rotate) || 0;
  if (rot === 0 || rot === 180) return { x, y, w, h };
  if (rot === 90 || rot === 270) return { x: x + (w - h) / 2, y: y + (h - w) / 2, w: h, h: w };
  const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([px, py]) => partPoint(el, px, py));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

function pinPosition(endpoint) {
  const i = typeof endpoint === 'string' ? endpoint.indexOf(':') : -1;
  if (i < 0) return null;
  const id = endpoint.slice(0, i);
  const el = partEls.get(id);
  const pin = el?.pinInfo?.find((p) => p.name === endpoint.slice(i + 1));
  if (!pin) return null;
  return { id, ...partPoint(el, pin.x, pin.y) };
}

function renderPins() {
  const circles = [];
  for (const [id, el] of partEls) {
    for (const pin of el.pinInfo ?? []) {
      const at = partPoint(el, pin.x, pin.y);
      const c = document.createElementNS(SVG_NS, 'circle');
      for (const [k, v] of Object.entries({ cx: at.x, cy: at.y, r: 3.6 })) c.setAttribute(k, v);
      c.dataset.endpoint = `${id}:${pin.name}`;
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = `${id}:${pin.name}`;
      c.append(title);
      circles.push(c);
    }
  }
  ui.pins.replaceChildren(...circles);
  markPins();
}

// ---- wire routing: orthogonal paths that avoid crossing parts

function partBoxes() {
  const boxes = new Map();
  for (const [id, el] of partEls) boxes.set(id, partBox(el));
  return boxes;
}

// Direction a wire leaves a pin: away from the nearest edge of its part.
function exitDirection(box, p) {
  const edges = [[0, -1, p.y - box.y], [0, 1, box.y + box.h - p.y], [-1, 0, p.x - box.x], [1, 0, box.x + box.w - p.x]];
  edges.sort((m, n) => m[2] - n[2]);
  return edges[0];
}

// Length of an axis-aligned segment inside a box (shrunk by 1 px).
function overlap(p, q, box) {
  const x0 = box.x + 1; const x1 = box.x + box.w - 1; const y0 = box.y + 1; const y1 = box.y + box.h - 1;
  if (p.y === q.y) {
    if (p.y <= y0 || p.y >= y1) return 0;
    return Math.max(0, Math.min(x1, Math.max(p.x, q.x)) - Math.max(x0, Math.min(p.x, q.x)));
  }
  if (p.x <= x0 || p.x >= x1) return 0;
  return Math.max(0, Math.min(y1, Math.max(p.y, q.y)) - Math.max(y0, Math.min(p.y, q.y)));
}

function pathCost(points, boxes) {
  let cost = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1];
    const q = points[i];
    cost += Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + 6;
    for (const box of boxes) {
      const inside = overlap(p, q, box);
      if (inside > 0) cost += 600 + inside * 20;
    }
  }
  return cost;
}

function routeWire(a, b, boxes, index, quick) {
  const all = [...boxes.values()];
  const stub = 10 + (index % 5) * 4;
  const [ax, ay] = exitDirection(boxes.get(a.id), a);
  const [bx, by] = exitDirection(boxes.get(b.id), b);
  const a1 = { x: a.x + ax * stub, y: a.y + ay * stub };
  const b1 = { x: b.x + bx * stub, y: b.y + by * stub };
  const gap = 8 + (index % 6) * 3;
  const levelsY = new Set([a1.y, b1.y, (a1.y + b1.y) / 2]);
  const levelsX = new Set([a1.x, b1.x, (a1.x + b1.x) / 2]);
  for (const box of all) {
    levelsY.add(box.y - gap); levelsY.add(box.y + box.h + gap);
    levelsX.add(box.x - gap); levelsX.add(box.x + box.w + gap);
  }
  let best = null;
  const consider = (middle) => {
    const cost = pathCost([a1, ...middle, b1], all);
    if (!best || cost < best.cost) best = { cost, middle };
  };
  for (const y of levelsY) consider([{ x: a1.x, y }, { x: b1.x, y }]);
  for (const x of levelsX) consider([{ x, y: a1.y }, { x, y: b1.y }]);
  if (best.cost >= 600 && !quick) {
    for (const y1 of levelsY) {
      for (const x of levelsX) {
        for (const y2 of levelsY) consider([{ x: a1.x, y: y1 }, { x, y: y1 }, { x, y: y2 }, { x: b1.x, y: y2 }]);
      }
    }
  }
  const points = [a, a1, ...best.middle, b1, b].filter((p, i, list) => i === 0 || p.x !== list[i - 1].x || p.y !== list[i - 1].y);
  return points.filter((p, i, list) => {
    if (i === 0 || i === list.length - 1) return true;
    const prev = list[i - 1];
    const next = list[i + 1];
    return !((prev.x === p.x && p.x === next.x) || (prev.y === p.y && p.y === next.y));
  });
}

// Direction a wire leaves a pin of a part at any angle: away from the nearest
// edge of the unrotated part, then turned with it.
function pinExit(endpoint) {
  const i = endpoint.indexOf(':');
  const el = partEls.get(endpoint.slice(0, i));
  const pin = el?.pinInfo?.find((p) => p.name === endpoint.slice(i + 1));
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const edges = [[0, -1, pin.y], [0, 1, h - pin.y], [-1, 0, pin.x], [1, 0, w - pin.x]];
  edges.sort((m, n) => m[2] - n[2]);
  return turn(el, edges[0][0], edges[0][1]);
}

// Wires to parts at odd angles (e.g. a ring of servos): a short stub along
// the pin's direction, then one horizontal and one vertical leg.
function simpleRoute(conn, a, b, index) {
  const stub = 8 + (index % 3) * 3;
  const da = pinExit(conn[0]);
  const db = pinExit(conn[1]);
  const a1 = { x: a.x + da.x * stub, y: a.y + da.y * stub };
  const b1 = { x: b.x + db.x * stub, y: b.y + db.y * stub };
  const corner = Math.abs(da.x) >= Math.abs(da.y) ? { x: b1.x, y: a1.y } : { x: a1.x, y: b1.y };
  return [a, a1, corner, b1, b];
}

// Routing instructions of a diagram.json connection (Wokwi's format):
// "h<n>" / "v<n>" move horizontally / vertically from the source pin; moves
// after "*" are applied from the target pin, last one first. The gap between
// the two ends is closed with a horizontal, then a vertical segment.
function instructionRoute(a, b, steps) {
  const star = steps.indexOf('*');
  const fromSource = star < 0 ? steps : steps.slice(0, star);
  const fromTarget = star < 0 ? [] : steps.slice(star + 1);
  const move = (p, step) => {
    const m = /^([hv])\s*(-?\d+(?:\.\d+)?)$/.exec(String(step).trim());
    if (!m) return p;
    const n = Number(m[2]);
    return m[1] === 'h' ? { x: p.x + n, y: p.y } : { x: p.x, y: p.y + n };
  };
  const head = [a];
  for (const step of fromSource) head.push(move(head.at(-1), step));
  const tail = [b];
  for (const step of [...fromTarget].reverse()) tail.push(move(tail.at(-1), step));
  tail.reverse();
  const p = head.at(-1);
  const q = tail[0];
  const points = [...head, { x: q.x, y: p.y }, ...tail];
  // Drop repeated points and points in the middle of a straight run.
  const same = (m, n) => Math.abs(m.x - n.x) < 0.01 && Math.abs(m.y - n.y) < 0.01;
  const unique = points.filter((pt, i) => i === 0 || !same(pt, points[i - 1]));
  return unique.filter((pt, i, list) => {
    if (i === 0 || i === list.length - 1) return true;
    const prev = list[i - 1];
    const next = list[i + 1];
    return !((Math.abs(prev.x - pt.x) < 0.01 && Math.abs(pt.x - next.x) < 0.01) || (Math.abs(prev.y - pt.y) < 0.01 && Math.abs(pt.y - next.y) < 0.01));
  });
}

function renderWires(quick = false) {
  const shapes = [];
  const boxes = partBoxes();
  (diagram?.connections ?? []).forEach((conn, index) => {
    if (!Array.isArray(conn)) return;
    const a = pinPosition(conn[0]);
    const b = pinPosition(conn[1]);
    if (!a || !b) return;
    const color = typeof conn[2] === 'string' && conn[2] ? conn[2] : 'green';
    const odd = !isSquare(Number(partEls.get(a.id).dataset.rotate)) || !isSquare(Number(partEls.get(b.id).dataset.rotate));
    const steps = Array.isArray(conn[3]) ? conn[3].filter((s) => typeof s === 'string') : [];
    const points = steps.length ? instructionRoute(a, b, steps)
      : odd ? simpleRoute(conn, a, b, index) : routeWire(a, b, boxes, index, quick);
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('stroke', color);
    path.dataset.index = String(index);
    const hit = document.createElementNS(SVG_NS, 'path');
    hit.setAttribute('d', d);
    hit.setAttribute('class', 'hit');
    hit.dataset.index = String(index);
    shapes.push(path, hit);
  });
  const draft = document.createElementNS(SVG_NS, 'path');
  draft.id = 'draft-wire';
  draft.setAttribute('class', 'draft');
  draft.setAttribute('stroke', '#7fd37f');
  shapes.push(draft);
  ui.wires.replaceChildren(...shapes);
  markSelection();
}

// ---------------------------------------------------------------- view: pan, zoom, fit

function applyView() {
  ui.world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
}

function fitView() {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const el of partEls.values()) {
    const box = partBox(el);
    minX = Math.min(minX, box.x); minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.w); maxY = Math.max(maxY, box.y + box.h);
  }
  const w = ui.canvas.clientWidth;
  const h = ui.canvas.clientHeight;
  if (!Number.isFinite(minX) || !w || !h) return;
  try {
    const box = ui.wires.getBBox();
    if (box.width || box.height) {
      minX = Math.min(minX, box.x); minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width); maxY = Math.max(maxY, box.y + box.height);
    }
  } catch { /* not rendered yet */ }
  const top = 72;          // room for the toolbar
  const pad = 24;
  const scale = Math.min(2, (w - pad * 2) / (maxX - minX), (h - top - pad) / (maxY - minY));
  view.scale = Math.max(0.2, scale);
  view.x = (w - (maxX - minX) * view.scale) / 2 - minX * view.scale;
  view.y = top + (h - top - pad - (maxY - minY) * view.scale) / 2 - minY * view.scale;
  applyView();
}

new ResizeObserver(() => { if (view.auto) fitView(); }).observe(ui.canvas);

function toWorld(e) {
  const rect = ui.canvas.getBoundingClientRect();
  return { x: (e.clientX - rect.left - view.x) / view.scale, y: (e.clientY - rect.top - view.y) / view.scale };
}

ui.canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const rect = ui.canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  const scale = Math.min(4, Math.max(0.2, view.scale * Math.exp(-e.deltaY * 0.0015)));
  view.x = sx - ((sx - view.x) / view.scale) * scale;
  view.y = sy - ((sy - view.y) / view.scale) * scale;
  view.scale = scale;
  view.auto = false;
  applyView();
}, { passive: false });

// ---------------------------------------------------------------- canvas editing

function markSelection() {
  for (const [id, el] of partEls) el.classList.toggle('selected', selection?.kind === 'part' && selection.id === id);
  for (const path of ui.wires.querySelectorAll('path:not(.hit)')) {
    path.classList.toggle('selected', selection?.kind === 'wire' && Number(path.dataset.index) === selection.index);
  }
}

function select(next) {
  selection = next;
  markSelection();
  renderProps();
}

function cancelWire() {
  wiringFrom = null;
  ui.canvas.classList.remove('wiring');
  document.getElementById('draft-wire')?.removeAttribute('d');
  for (const c of ui.pins.querySelectorAll('circle.active')) c.classList.remove('active');
}

function clickPin(endpoint, circle) {
  if (!wiringFrom) {
    wiringFrom = endpoint;
    circle.classList.add('active');
    ui.canvas.classList.add('wiring');
    setStatus(coarse.matches ? `Wiring from ${endpoint}: tap another pin (drag or pinch to move; tap empty space to cancel)`
      : `Wiring from ${endpoint}: click another pin (Esc cancels)`);
    return;
  }
  if (endpoint !== wiringFrom) {
    diagram.connections.push([wiringFrom, endpoint, 'green', []]);
    commitDiagram();
    renderWires();
    setStatus(`Connected ${wiringFrom} → ${endpoint}`);
  }
  cancelWire();
}

// ---- touch: one finger pans the view or drags a part, two fingers pinch to zoom (also while it runs)

const isFinger = (e) => e.pointerType === 'touch';
const fingers = new Map();   // pointerId -> { x, y }: the fingers panning, dragging or pinching the canvas
let gesture = null;          // the pan or part drag in progress: { end() }
let pinch = null;            // the view and the fingers when a pinch started

function startPinch(e) {
  gesture?.end();
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const [a, b] = [...fingers.values()];
  const rect = ui.canvas.getBoundingClientRect();
  const mx = (a.x + b.x) / 2 - rect.left;
  const my = (a.y + b.y) / 2 - rect.top;
  // The canvas point between the fingers stays between them.
  pinch = { dist: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), scale: view.scale, wx: (mx - view.x) / view.scale, wy: (my - view.y) / view.scale };
  view.auto = false;
}

window.addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!pinch || fingers.size < 2) return;
  const [a, b] = [...fingers.values()];
  const rect = ui.canvas.getBoundingClientRect();
  const scale = Math.min(4, Math.max(0.2, (pinch.scale * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.dist));
  view.x = (a.x + b.x) / 2 - rect.left - pinch.wx * scale;
  view.y = (a.y + b.y) / 2 - rect.top - pinch.wy * scale;
  view.scale = scale;
  applyView();
});
const liftFinger = (e) => {
  if (fingers.delete(e.pointerId) && fingers.size < 2) pinch = null;
};
window.addEventListener('pointerup', liftFinger);
window.addEventListener('pointercancel', liftFinger);

// The pin under the pointer. A finger gets a bigger target: the nearest pin within
// about 14 screen pixels (never so far that a small part can't be grabbed).
function pinAt(e) {
  const hit = e.target.closest?.('circle[data-endpoint]');
  if (hit || !isFinger(e)) return hit ?? null;
  const p = toWorld(e);
  let best = null;
  let bestDist = Math.max(3.6, Math.min(8, 14 / view.scale));
  for (const c of ui.pins.children) {
    const d = Math.hypot(c.cx.baseVal.value - p.x, c.cy.baseVal.value - p.y);
    if (d <= bestDist) { best = c; bestDist = d; }
  }
  return best;
}

ui.canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  ui.canvas.focus({ preventScroll: true });
  const partEl = e.target.closest?.('#parts > *');
  if (isFinger(e) && fingers.size) {
    // A second finger pinches; while it runs, a finger on a part presses that part instead.
    if (fingers.size === 1 && !(sim && partEl)) startPinch(e);
    return;
  }
  const pin = !sim && diagram ? pinAt(e) : null;
  if (pin) {
    e.preventDefault();
    clickPin(pin.dataset.endpoint, pin);
    return;
  }
  // While wiring, the view can still move to reach the other pin; a click on empty space cancels.
  if (wiringFrom) { pan(e, () => { cancelWire(); setStatus('Wiring cancelled'); }); return; }
  const wire = e.target.closest?.('path.hit');
  if (wire && !sim) { select({ kind: 'wire', index: Number(wire.dataset.index) }); return; }
  if (partEl) {
    if (sim) { showControls(partEl.dataset.partId); return; }   // running: the part handles the click
    select({ kind: 'part', id: partEl.dataset.partId });
    dragPart(e, partEl);
    return;
  }
  if (!e.target.closest?.('#controls')) hideControls();
  select(null);
  pan(e);
});

ui.canvas.addEventListener('pointermove', (e) => {
  if (!wiringFrom || isFinger(e)) return;
  const from = pinPosition(wiringFrom);
  const to = toWorld(e);
  if (from) document.getElementById('draft-wire')?.setAttribute('d', `M${from.x} ${from.y}L${to.x} ${to.y}`);
});

// Follow one pointer (by id, so a second finger doesn't jerk it) until it lifts or a pinch takes over.
function track(e, { move, end }) {
  const id = e.pointerId;
  if (isFinger(e)) fingers.set(id, { x: e.clientX, y: e.clientY });
  const onMove = (ev) => { if (ev.pointerId === id) move(ev); };
  const finish = (ev) => {
    if (ev && ev.pointerId !== id) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    if (gesture === current) gesture = null;
    end(ev?.type === 'pointerup');
  };
  const current = { end: () => finish(null) };
  gesture = current;
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}

function pan(e, onTap) {
  const start = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
  const slop = isFinger(e) ? 8 : 2;
  let moved = false;
  ui.canvas.classList.add('panning');
  track(e, {
    move: (ev) => {
      view.x = start.vx + ev.clientX - start.x;
      view.y = start.vy + ev.clientY - start.y;
      if (Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) > slop) moved = true;
      if (moved) view.auto = false;
      applyView();
    },
    end: (lifted) => {
      ui.canvas.classList.remove('panning');
      if (lifted && !moved) onTap?.();
    },
  });
}

function dragPart(e, el) {
  const part = diagram?.parts.find((p) => p.id === el.dataset.partId);
  if (!part) return;
  const start = toWorld(e);
  const origin = { left: Number(part.left) || 0, top: Number(part.top) || 0 };
  const slop = isFinger(e) ? 8 : 4;
  let moved = false;
  let frame = 0;
  track(e, {
    move: (ev) => {
      const p = toWorld(ev);
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      if (!moved && Math.hypot(dx, dy) * view.scale < slop) return;
      moved = true;
      part.left = Math.round(origin.left + dx);
      part.top = Math.round(origin.top + dy);
      el.style.left = `${part.left}px`;
      el.style.top = `${part.top}px`;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; renderWires(true); });
    },
    end: () => {
      cancelAnimationFrame(frame);
      if (!moved) return;
      commitDiagram();
      renderWires();
      renderPins();
    },
  });
}

// Add a catalog part at `at` (canvas point) or the middle of the view. A board
// replaces the current board: same id and place, wires to pins the new board
// also has are kept.
async function addPart(item, at) {
  if (!diagram) { setStatus('Fix diagram.json first', 'error'); return; }
  if (sim) stopSimulation();
  const center = at ?? { x: (ui.canvas.clientWidth / 2 - view.x) / view.scale, y: (ui.canvas.clientHeight / 2 - view.y) / view.scale };
  if (item.board) {
    const current = diagram.parts.find((p) => BOARD_KEYS[p.type]);
    if (current) {
      if (current.type === item.type) { setStatus(`The circuit already has an ${item.label}`); return; }
      if (boardLanguage(BOARDS[current.type]) !== boardLanguage(BOARDS[item.type])) {
        setStatus(boardLanguage(BOARDS[item.type]) === 'micropython'
          ? `The ${BOARD_NAMES[item.board]} runs MicroPython, not Arduino code: start a ＋ New project with it`
          : `The ${BOARD_NAMES[item.board]} runs Arduino code, not MicroPython: start a ＋ New project with it`, 'error');
        return;
      }
      const valid = new Set(boardPinNames(BOARDS[item.type]));
      const before = diagram.connections.length;
      diagram.connections = diagram.connections.filter((c) => !Array.isArray(c)
        || [c[0], c[1]].every((ep) => !String(ep).startsWith(`${current.id}:`) || valid.has(String(ep).slice(current.id.length + 1))));
      current.type = item.type;
      if (current.attrs) delete current.attrs.__fakeRamSize;
      commitDiagram();
      await renderCircuit();
      select({ kind: 'part', id: current.id });
      const dropped = before - diagram.connections.length;
      setStatus(`Board is now ${item.label}${dropped ? `; ${dropped} wire(s) to pins it doesn't have were removed` : ''}`, 'ok');
      if (project.kind === 'mine') saveNow().catch(showError);
      return;
    }
  }
  const used = new Set(diagram.parts.map((p) => p.id));
  let id = item.board ? BOARD_IDS[item.board] : null;
  if (!id || used.has(id)) {
    let n = 1;
    while (used.has(`${item.prefix}${n}`)) n++;
    id = `${item.prefix}${n}`;
  }
  const part = { type: item.type, id, top: Math.round(center.y - 30), left: Math.round(center.x - 30), attrs: { ...(item.attrs ?? {}) } };
  diagram.parts.push(part);
  commitDiagram();
  view.auto = false;
  await renderCircuit();
  // Now that its size is known: centre it on the drop point, or (added with a
  // click) on the nearest free spot so it doesn't land on the board.
  const elm = partEls.get(part.id);
  if (elm && (elm.offsetWidth || elm.offsetHeight)) {
    const spot = at ? center : freeSpot(part.id, center, elm.offsetWidth, elm.offsetHeight);
    part.left = Math.round(spot.x - elm.offsetWidth / 2);
    part.top = Math.round(spot.y - elm.offsetHeight / 2);
    elm.style.left = `${part.left}px`;
    elm.style.top = `${part.top}px`;
    commitDiagram({ amend: true });
    renderWires();
    renderPins();
    if (!inView(partBox(elm))) { view.auto = true; fitView(); }
  }
  select({ kind: 'part', id: part.id });
  setStatus(coarse.matches ? `Added ${part.id}: drag it, then tap two pins to wire it (zoom in with two fingers)`
    : `Added ${part.id}: drag it (R rotates), then click two pins to wire it`);
}

// Centre point nearest to `center` where a w x h part overlaps no other part.
function freeSpot(id, center, w, h) {
  const margin = 16;
  const boxes = [...partEls].filter(([other]) => other !== id).map(([, e]) => partBox(e));
  const free = (x, y) => boxes.every((b) => x + w / 2 + margin <= b.x || x - w / 2 - margin >= b.x + b.w
    || y + h / 2 + margin <= b.y || y - h / 2 - margin >= b.y + b.h);
  if (free(center.x, center.y)) return center;
  for (let r = 40; r <= 1200; r += 40) {
    // Above, right, below, left first, then around the ring.
    for (let i = 0; i < 16; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 8;
      const x = center.x + Math.round(Math.cos(a) * r);
      const y = center.y + Math.round(Math.sin(a) * r);
      if (free(x, y)) return { x, y };
    }
  }
  return center;
}

// Is a canvas rectangle fully inside the visible canvas (below the toolbar)?
function inView(box) {
  const x0 = view.x + box.x * view.scale;
  const y0 = view.y + box.y * view.scale;
  return x0 >= 0 && y0 >= 64 && x0 + box.w * view.scale <= ui.canvas.clientWidth && y0 + box.h * view.scale <= ui.canvas.clientHeight;
}

// ---- properties panel: the selected part's attributes, or the selected wire's colour

const typeLabel = (type, attrs) => CATALOG.find((c) => c.type === type && (c.attrs?.pins ?? 'full') === (attrs?.pins ?? 'full'))?.label
  ?? CATALOG.find((c) => c.type === type)?.label ?? type;

function renderProps() {
  if (!selection || sim || !diagram) { ui.props.hidden = true; return; }
  const nodes = [];
  if (selection.kind === 'wire') {
    const conn = diagram.connections[selection.index];
    if (!Array.isArray(conn)) { ui.props.hidden = true; return; }
    nodes.push(el('div', { className: 'props-title', textContent: 'Wire' }), el('div', { className: 'props-sub', textContent: `${conn[0]} → ${conn[1]}` }));
    const swatches = el('div', { className: 'swatches' }, ...WIRE_COLORS.map((color) => {
      const b = el('button', { className: `swatch${conn[2] === color ? ' active' : ''}`, title: color });
      b.style.background = color;
      b.addEventListener('click', () => {
        conn[2] = color;
        commitDiagram();
        renderWires();
        renderProps();
      });
      return b;
    }));
    nodes.push(swatches);
    nodes.push(el('div', { className: 'props-actions' }, propsButton('Delete wire', () => deleteSelection(), 'danger')));
  } else {
    const part = diagram.parts.find((p) => p.id === selection.id);
    if (!part) { ui.props.hidden = true; return; }
    nodes.push(el('div', { className: 'props-title', textContent: part.id }), el('div', { className: 'props-sub', textContent: typeLabel(part.type, part.attrs) }));
    for (const prop of PROPS[part.type] ?? []) nodes.push(propField(part, prop));
    if (BOARD_KEYS[part.type]) nodes.push(el('div', { className: 'props-hint', textContent: 'To change the board, add another board from ＋.' }));
    nodes.push(el('div', { className: 'props-actions' },
      propsButton(coarse.matches ? 'Rotate' : 'Rotate (R)', () => rotateSelection()),
      propsButton('Delete', () => deleteSelection(), 'danger')));
  }
  ui.props.replaceChildren(...nodes);
  ui.props.hidden = false;
}

function propsButton(text, onClick, kind = '') {
  const b = el('button', { className: `props-button ${kind}`, textContent: text, type: 'button' });
  b.addEventListener('click', onClick);
  return b;
}

function propField(part, prop) {
  const value = part.attrs?.[prop.name] ?? prop.fallback ?? '';
  let input;
  if (prop.kind === 'select') {
    input = el('select', {}, ...prop.options.map((o) => new Option(o === '' ? 'none' : o, o)));
    input.value = prop.options.includes(String(value)) ? String(value) : String(prop.fallback ?? prop.options[0]);
  } else {
    input = el('input', { type: prop.kind === 'number' ? 'number' : 'text', value: String(value), placeholder: prop.hint ?? '' });
    if (prop.kind === 'number') Object.assign(input, { min: prop.min, max: prop.max, step: prop.step });
  }
  input.addEventListener('change', () => setPartAttr(part, prop.name, input.value));
  return el('label', { className: 'props-field' }, el('span', { textContent: prop.label }), input);
}

async function setPartAttr(part, name, value) {
  part.attrs ??= {};
  if (value === '' || value === undefined) delete part.attrs[name];
  else part.attrs[name] = String(value);
  // Pins can depend on attributes (LCD I2C/parallel, digits, ring size): drop wires to pins that are gone.
  const pins = partPins(part.type, part.attrs);
  let dropped = 0;
  if (pins) {
    const before = diagram.connections.length;
    diagram.connections = diagram.connections.filter((c) => !Array.isArray(c)
      || [c[0], c[1]].every((ep) => !String(ep).startsWith(`${part.id}:`) || pins.includes(String(ep).slice(part.id.length + 1))));
    dropped = before - diagram.connections.length;
  }
  commitDiagram();
  await renderCircuit();
  renderProps();
  setStatus(`${part.id}: ${name} = ${value || 'default'}${dropped ? ` (${dropped} wire(s) to pins it no longer has were removed)` : ''}`);
}

function rotateSelection() {
  const part = diagram?.parts.find((p) => p.id === selection.id);
  const el = partEls.get(selection.id);
  if (!part || !el) return;
  const rot = ((Number(part.rotate) || 0) + 90) % 360;
  if (rot) part.rotate = rot; else delete part.rotate;
  setRotation(el, rot);
  commitDiagram();
  renderWires();
  renderPins();
  setStatus(`${part.id} rotated to ${rot}°`);
}

function deleteSelection() {
  if (!selection || !diagram) return;
  if (selection.kind === 'wire') {
    diagram.connections.splice(selection.index, 1);
    setStatus('Wire deleted');
  } else {
    const { id } = selection;
    diagram.parts = diagram.parts.filter((p) => p.id !== id);
    diagram.connections = diagram.connections.filter((c) => !(Array.isArray(c) && [c[0], c[1]].some((ep) => String(ep).startsWith(`${id}:`))));
    setStatus(`${id} and its wires deleted`);
  }
  selection = null;
  renderProps();
  commitDiagram();
  renderCircuit().catch(showError);
}

// ---------------------------------------------------------------- SD card contents

// Files for a project's microSD card (project.json "sdcard"), fetched once per project.
const sdCache = new Map();
async function sdCardFiles(proj) {
  if (!proj.meta.sdcard) return null;
  if (!sdCache.has(proj.slug)) {
    sdCache.set(proj.slug, backend.sdcard(proj.slug).then((sd) => sd && {
      dirs: sd.dirs,
      files: sd.files.map((f) => ({ path: f.path, data: Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0)) })),
    }).catch(() => null));
  }
  return sdCache.get(proj.slug);
}

// ---------------------------------------------------------------- input to parts

// The board the circuit uses ('uno' | 'nano' | 'mega'): its board part, else the project's.
function boardKey() {
  const board = diagram?.parts.find((p) => BOARD_KEYS[p.type]);
  return BOARD_KEYS[board?.type] ?? project?.meta.board ?? 'uno';
}

// Current setting of an interactive part's control, sent when a run starts.
function initialInput(el, part) {
  switch (part.type) {
    case 'wokwi-potentiometer':
    case 'wokwi-slide-potentiometer':
      return { type: 'value', value: Number(el.value) || 0 };
    case 'wokwi-slide-switch':
      return { type: 'value', value: Number(el.value) || 0 };
    case 'wokwi-dip-switch-8':
      return { type: 'values', values: [...(el.values ?? [])] };
    default:
      return null;
  }
}

function attachInput(el, part) {
  if (part.type === 'wokwi-pushbutton' || part.type === 'wokwi-pushbutton-6mm') {
    el.addEventListener('button-press', () => sim?.input(part.id, { type: 'press' }));
    el.addEventListener('button-release', () => sim?.input(part.id, { type: 'release' }));
  } else if (part.type === 'wokwi-membrane-keypad') {
    el.addEventListener('button-press', (e) => sim?.input(part.id, { type: 'press', key: e.detail.key }));
    el.addEventListener('button-release', (e) => sim?.input(part.id, { type: 'release', key: e.detail.key }));
  } else if (part.type === 'board-ili9341-cap-touch') {
    el.addEventListener('touch', (e) => sim?.input(part.id, { type: 'touch', x: e.detail.x, y: e.detail.y }));
    el.addEventListener('release', () => sim?.input(part.id, { type: 'release' }));
  } else if (part.type === 'wokwi-ky-040') {
    el.addEventListener('button-press', () => sim?.input(part.id, { type: 'press' }));
    el.addEventListener('button-release', () => sim?.input(part.id, { type: 'release' }));
    el.addEventListener('rotate-cw', () => sim?.input(part.id, { type: 'rotate', direction: 'cw' }));
    el.addEventListener('rotate-ccw', () => sim?.input(part.id, { type: 'rotate', direction: 'ccw' }));
  } else if (part.type === 'wokwi-potentiometer' || part.type === 'wokwi-slide-potentiometer') {
    el.addEventListener('input', () => sim?.input(part.id, { type: 'value', value: Number(el.value) || 0 }));
  } else if (part.type === 'wokwi-slide-switch') {
    el.addEventListener('input', () => sim?.input(part.id, { type: 'value', value: Number(el.value) || 0 }));
  } else if (part.type === 'wokwi-dip-switch-8') {
    el.addEventListener('switch-change', () => sim?.input(part.id, { type: 'values', values: [...el.values] }));
  } else if (part.type === 'wokwi-analog-joystick') {
    el.addEventListener('input', () => sim?.input(part.id, { type: 'move', x: el.xValue, y: el.yValue }));
    el.addEventListener('button-press', () => sim?.input(part.id, { type: 'press' }));
    el.addEventListener('button-release', () => sim?.input(part.id, { type: 'release' }));
  } else if (BOARDS[part.type]) {
    el.addEventListener('button-press', (e) => { if (e.detail === 'reset') holdReset(); });
    el.addEventListener('button-release', (e) => { if (e.detail === 'reset') releaseReset(); });
  }
}

// ---- live controls for sensors (click a sensor while the simulation runs)

let controlsFor = null;
const controlValues = new Map();     // "part:event" -> value, kept for the run

function hideControls() {
  controlsFor = null;
  ui.controls.hidden = true;
}

function showControls(id) {
  const part = diagram?.parts.find((p) => p.id === id);
  const specs = part && CONTROLS[part.type];
  if (!specs || !sim) { hideControls(); return; }
  controlsFor = id;
  const nodes = [el('div', { className: 'props-title', textContent: id }), el('div', { className: 'props-sub', textContent: typeLabel(part.type, part.attrs) })];
  for (const spec of specs) {
    if (spec.kind === 'button') {
      nodes.push(propsButton(spec.label, () => {
        sim?.input(id, { type: spec.event });
        setStatus(`${id}: ${spec.label.toLowerCase()}`);
      }));
      continue;
    }
    const key = `${id}:${spec.event}`;
    const start = Number(part.attrs?.[spec.attr] ?? spec.fallback);
    const value = controlValues.get(key) ?? (Number.isFinite(start) ? start : spec.fallback);
    // Log sliders (light) move in powers of ten.
    const toSlider = (v) => (spec.log ? Math.log10(v) : v);
    const fromSlider = (v) => (spec.log ? Number((10 ** v).toPrecision(3)) : Number(v));
    const slider = el('input', { type: 'range', min: toSlider(spec.min), max: toSlider(spec.max), step: spec.log ? 0.01 : spec.step ?? 1, value: toSlider(value) });
    const readout = el('span', { className: 'readout', textContent: `${value} ${spec.unit}` });
    slider.addEventListener('input', () => {
      const v = fromSlider(slider.value);
      readout.textContent = `${v} ${spec.unit}`;
      controlValues.set(key, v);
      sim?.input(id, { type: spec.event, value: v });
    });
    nodes.push(el('label', { className: 'props-field' }, el('span', {}, `${spec.label} `, readout), slider));
  }
  ui.controls.replaceChildren(...nodes);
  ui.controls.hidden = false;
  // Phones: a sheet at the bottom (style.css). Otherwise beside the part, inside the canvas.
  if (phone.matches) { ui.controls.style.left = ''; ui.controls.style.top = ''; return; }
  const box = partBox(partEls.get(id));
  const x = view.x + (box.x + box.w) * view.scale + 12;
  const y = view.y + box.y * view.scale;
  const w = ui.controls.offsetWidth;
  const h = ui.controls.offsetHeight;
  ui.controls.style.left = `${Math.max(8, Math.min(x, ui.canvas.clientWidth - w - 8))}px`;
  ui.controls.style.top = `${Math.max(70, Math.min(y, ui.canvas.clientHeight - h - 8))}px`;
}

// Keyboard: a pushbutton's "key" attribute, or the keypad's own keys.
// Releases are tracked by physical key, so Shift+3 (#) releases correctly.
const heldKeys = new Map();

function keyTarget(e) {
  const key = e.key.toLowerCase();
  const parts = diagram?.parts ?? [];
  const button = parts.find((p) => (p.type === 'wokwi-pushbutton' || p.type === 'wokwi-pushbutton-6mm') && String(p.attrs?.key ?? '').toLowerCase() === key);
  if (button && partEls.has(button.id)) {
    const el = partEls.get(button.id);
    return { press: () => el.down(), release: () => el.up({ ctrlKey: false, metaKey: false }) };
  }
  // Rotary encoder (KY-040): Space presses the knob, arrows turn it (as in Wokwi's part docs).
  const encoder = parts.find((p) => p.type === 'wokwi-ky-040');
  if (encoder && partEls.has(encoder.id)) {
    const id = encoder.id;
    if (e.key === ' ') return { press: () => sim?.input(id, { type: 'press' }), release: () => sim?.input(id, { type: 'release' }) };
    const turn = { ArrowRight: 'cw', ArrowUp: 'cw', ArrowLeft: 'ccw', ArrowDown: 'ccw' }[e.key];
    if (turn) return { press: () => sim?.input(id, { type: 'rotate', direction: turn }), release: () => {} };
  }
  const keypad = parts.find((p) => p.type === 'wokwi-membrane-keypad');
  if (keypad && partEls.has(keypad.id) && /^[0-9a-d*#]$/i.test(e.key)) {
    const el = partEls.get(keypad.id);
    const label = e.key.toUpperCase();
    return { press: () => el.keyStrokeDown(label), release: () => el.keyStrokeUp(label) };
  }
  return null;
}

const isTyping = (e) => e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement
  || e.target instanceof HTMLSelectElement || e.target?.isContentEditable;

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); toggleRun(); return; }
  // Ctrl+. pauses / resumes, Ctrl+Shift+. resets (by key position: Shift+. is ">" on many layouts).
  if ((e.ctrlKey || e.metaKey) && e.code === 'Period' && sim) { e.preventDefault(); if (e.shiftKey) resetRun(); else togglePause(); return; }
  if (e.key === 'Escape') { closeMenus(); if (wiringFrom) cancelWire(); else select(null); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase()) && !isTyping(e)
    && !e.target.closest?.('#blocks, .blocklyWidgetDiv, .blocklyDropDownDiv')) {
    e.preventDefault();
    stepCircuit(e.key.toLowerCase() === 'y' || e.shiftKey);
    return;
  }
  if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.('#blocks, .blocklyWidgetDiv, .blocklyDropDownDiv') && !sim) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selection && !sim) { e.preventDefault(); deleteSelection(); return; }
  if (e.key.toLowerCase() === 'r' && selection?.kind === 'part' && !sim) { e.preventDefault(); rotateSelection(); return; }
  if (!sim) return;
  if (e.repeat) { if (heldKeys.has(e.code)) e.preventDefault(); return; }
  const target = keyTarget(e);
  if (!target) return;
  e.preventDefault();
  heldKeys.get(e.code)?.release();
  heldKeys.set(e.code, target);
  target.press();
});

document.addEventListener('keyup', (e) => {
  const target = heldKeys.get(e.code);
  if (!target) return;
  heldKeys.delete(e.code);
  target.release();
});

window.addEventListener('blur', () => {
  for (const target of heldKeys.values()) target.release();
  heldKeys.clear();
});

// ---------------------------------------------------------------- sound

const sound = {
  ctx: null,
  voices: new Map(),
  enabled: true,
  unlock() {
    try {
      this.ctx ??= new AudioContext();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  },
  set(id, frequency, volume) {
    if (!this.ctx) return;
    let voice = this.voices.get(id);
    if (!voice) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      gain.gain.value = 0;
      osc.connect(gain).connect(this.ctx.destination);
      osc.start();
      voice = { osc, gain };
      this.voices.set(id, voice);
    }
    const now = this.ctx.currentTime;
    const on = this.enabled && frequency > 0;
    if (on) voice.osc.frequency.setTargetAtTime(frequency, now, 0.002);
    voice.gain.gain.setTargetAtTime(on ? volume : 0, now, 0.004);
  },
  silence() {
    if (!this.ctx) return;
    for (const { gain } of this.voices.values()) gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.004);
  },
  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock(); else this.silence();
    ui.moreMenu.querySelector('[data-action="sound"]').textContent = this.enabled ? 'Mute sound' : 'Unmute sound';
    setStatus(this.enabled ? 'Sound on' : 'Sound muted');
  },
};

// ---------------------------------------------------------------- rendering part state

function setProp(el, key, value) {
  if (el[key] !== value) el[key] = value;
}

function sameArray(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// The LCD font with CGRAM characters 0-7 (and their 8-15 mirrors).
// CGRAM bit 4 is the leftmost pixel; the element's font uses bit 0.
function fontWithCgram(cgram) {
  const font = new Uint8Array(fontA00);
  for (let c = 0; c < 8; c++) {
    for (let row = 0; row < 8; row++) {
      const bits = cgram[c * 8 + row] & 0x1f;
      let mirrored = 0;
      for (let b = 0; b < 5; b++) if (bits & (1 << b)) mirrored |= 1 << (4 - b);
      font[c * 8 + row] = mirrored;
      font[(c + 8) * 8 + row] = mirrored;
    }
  }
  return font;
}

let lastSerialAt = -Infinity;

function applyState(id, el, state) {
  switch (el.tagName.toLowerCase()) {
    case 'wokwi-led':
      setProp(el, 'value', state.on);
      setProp(el, 'brightness', state.on ? Math.round(state.brightness * 20) / 20 : 0);
      break;
    case 'wokwi-buzzer': {
      setProp(el, 'hasSignal', state.playing);
      const part = diagram?.parts.find((p) => p.id === id);
      const volume = Math.min(1, Math.max(0, Number(part?.attrs?.volume ?? 0.1) || 0)) * 0.4;
      sound.set(id, state.playing ? state.frequency : 0, volume);
      break;
    }
    case 'wokwi-servo':
      setProp(el, 'angle', state.angle);
      break;
    case 'rel-ssd1306':
    case 'rel-max7219-matrix':
      if (el.dataset.version !== String(state.version)) {
        el.dataset.version = String(state.version);
        el.pixels = state.pixels;
      }
      break;
    case 'rel-ili9341-cap-touch':
      if (el.dataset.version !== String(state.version)) {
        el.dataset.version = String(state.version);
        el.show(state);
      }
      break;
    case 'rel-tm1637':
      if (el.dataset.version !== String(state.version)) {
        el.dataset.version = String(state.version);
        el.segments = state.segments;
        el.colon = state.colon;
      }
      break;
    case 'wokwi-ky-040':
      setProp(el, 'angle', state.angle);
      break;
    case 'wokwi-lcd1602':
    case 'wokwi-lcd2004': {
      if (!sameArray(el.characters, state.characters)) el.characters = state.characters;
      setProp(el, 'backlight', state.backlight !== false);
      const signature = state.cgram.join(',');
      if (el.dataset.cgram !== signature) {
        el.dataset.cgram = signature;
        el.font = fontWithCgram(state.cgram);
      }
      setProp(el, 'cursor', state.cursor);
      setProp(el, 'blink', state.blink);
      setProp(el, 'cursorX', state.cursorX);
      setProp(el, 'cursorY', state.cursorY);
      break;
    }
    case 'wokwi-7segment':
      if (!sameArray(el.values, state.values)) el.values = state.values;
      setProp(el, 'colonValue', state.colonValue);
      break;
    case 'wokwi-rgb-led':
      setProp(el, 'ledRed', Math.round(state.r * 20) / 20);
      setProp(el, 'ledGreen', Math.round(state.g * 20) / 20);
      setProp(el, 'ledBlue', Math.round(state.b * 20) / 20);
      break;
    case 'wokwi-led-bar-graph':
      if (!sameArray(el.values, state.values)) el.values = state.values;
      break;
    case 'wokwi-photoresistor-sensor':
      setProp(el, 'ledPower', state.powered);
      setProp(el, 'ledDO', state.ledDO);
      break;
    case 'wokwi-neopixel':
    case 'wokwi-led-ring':
    case 'wokwi-neopixel-matrix': {
      const version = `${state.version}/${state.powered}`;
      if (el.dataset.version === version) break;
      el.dataset.version = version;
      showPixels(el, state);
      break;
    }
    case 'rel-pi-pico':
      setProp(el, 'led', state.led13);
      break;
    case 'wokwi-arduino-uno':
    case 'wokwi-arduino-nano':
    case 'wokwi-arduino-mega':
      setProp(el, 'led13', state.led13);
      setProp(el, 'ledPower', true);
      setProp(el, 'ledTX', performance.now() - lastSerialAt < 50);
      break;
    default:
  }
}

// WS2812 colours (0-255) onto a NeoPixel element (0-1 per channel).
function showPixels(el, { pixels, powered }) {
  const count = pixels.length / 3;
  const color = (i) => (powered ? { r: pixels[i * 3] / 255, g: pixels[i * 3 + 1] / 255, b: pixels[i * 3 + 2] / 255 } : { r: 0, g: 0, b: 0 });
  const tag = el.tagName.toLowerCase();
  if (tag === 'wokwi-neopixel') {
    const { r, g, b } = color(0);
    setProp(el, 'r', r); setProp(el, 'g', g); setProp(el, 'b', b);
  } else if (tag === 'wokwi-led-ring') {
    for (let i = 0; i < count; i++) el.setPixel(i, color(i));
  } else {
    const cols = Number(el.cols) || 8;
    const serpentine = el.getAttribute('layout') === 'serpentine';
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / cols);
      const col = serpentine && row % 2 ? cols - 1 - (i % cols) : i % cols;
      el.setPixel(row, col, color(i));
    }
  }
}

let lastInfoAt = 0;

function renderFrame() {
  if (!sim) return;
  const states = sim.partStates(40);
  for (const [id, state] of Object.entries(states)) {
    const el = partEls.get(id);
    if (el) applyState(id, el, state);
  }
  const now = performance.now();
  if (now - lastInfoAt > 90) {
    lastInfoAt = now;
    const ms = Math.floor(sim.timeMs);
    ui.simTime.textContent = `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
  }
}

// What the parts look like with the power off.
function resetParts() {
  for (const el of partEls.values()) {
    switch (el.tagName.toLowerCase()) {
      case 'wokwi-led': setProp(el, 'value', false); break;
      case 'wokwi-buzzer': setProp(el, 'hasSignal', false); break;
      case 'wokwi-lcd1602':
      case 'wokwi-lcd2004':
        el.characters = new Uint8Array((Number(el.numCols) || 16) * (Number(el.numRows) || 2)).fill(0x20);
        setProp(el, 'backlight', true);
        el.font = fontA00;
        delete el.dataset.cgram;
        setProp(el, 'cursor', false);
        setProp(el, 'blink', false);
        break;
      case 'wokwi-7segment':
        el.values = new Array(el.values?.length ?? 8).fill(0);
        setProp(el, 'colonValue', false);
        break;
      case 'wokwi-rgb-led':
        setProp(el, 'ledRed', 0); setProp(el, 'ledGreen', 0); setProp(el, 'ledBlue', 0);
        break;
      case 'wokwi-led-bar-graph':
        el.values = new Array(10).fill(0);
        break;
      case 'wokwi-photoresistor-sensor':
        setProp(el, 'ledPower', false); setProp(el, 'ledDO', false);
        break;
      case 'wokwi-neopixel':
        setProp(el, 'r', 0); setProp(el, 'g', 0); setProp(el, 'b', 0);
        delete el.dataset.version;
        break;
      case 'wokwi-led-ring':
      case 'wokwi-neopixel-matrix':
        el.reset?.();
        delete el.dataset.version;
        break;
      case 'rel-ssd1306':
      case 'rel-max7219-matrix':
        el.pixels = null;
        delete el.dataset.version;
        break;
      case 'rel-ili9341-cap-touch':
        el.clear();
        delete el.dataset.version;
        break;
      case 'rel-tm1637':
        el.segments = [0, 0, 0, 0];
        el.colon = false;
        delete el.dataset.version;
        break;
      case 'rel-pi-pico':
        setProp(el, 'led', false);
        break;
      case 'wokwi-arduino-uno':
      case 'wokwi-arduino-nano':
      case 'wokwi-arduino-mega':
        setProp(el, 'led13', false);
        setProp(el, 'ledPower', false);
        setProp(el, 'ledTX', false);
        break;
      default:
    }
  }
}

// ---------------------------------------------------------------- serial monitor

let serialBuffer = '';
let serialFlushPending = false;

function showMonitor(mode) {
  ui.monitor.hidden = false;
  ui.monitor.classList.toggle('error', mode === 'error');
  ui.monitorTitle.textContent = mode === 'error' ? 'Compilation failed' : 'Serial Monitor';
  if (view.auto) requestAnimationFrame(fitView);
}

function hideMonitor() {
  ui.monitor.hidden = true;
  ui.monitor.classList.remove('error');
  if (view.auto) requestAnimationFrame(fitView);
}

function appendSerial(text) {
  lastSerialAt = performance.now();
  if (ui.monitor.hidden) showMonitor('serial');
  serialBuffer += text;
  if (serialFlushPending) return;
  serialFlushPending = true;
  requestAnimationFrame(() => {
    serialFlushPending = false;
    const atBottom = ui.serial.scrollTop + ui.serial.clientHeight >= ui.serial.scrollHeight - 4;
    ui.serial.textContent = (ui.serial.textContent + serialBuffer).slice(-50_000);
    serialBuffer = '';
    if (atBottom) ui.serial.scrollTop = ui.serial.scrollHeight;
  });
}

ui.monitorClear.addEventListener('click', () => { ui.serial.textContent = ''; });
ui.monitorClose.addEventListener('click', hideMonitor);
ui.serialInput.addEventListener('keydown', (e) => {
  // MicroPython: Ctrl+C (with nothing selected) interrupts the running program, as in a terminal.
  if (e.key === 'c' && e.ctrlKey && sim?.boardDef.mcu === 'rp2040' && ui.serialInput.selectionStart === ui.serialInput.selectionEnd) {
    e.preventDefault();
    sim.serialWrite('\x03');
    return;
  }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  if (!sim) { setStatus('Start the simulation to send serial input'); return; }
  sim.serialWrite(`${ui.serialInput.value}\n`);
  ui.serialInput.value = '';
});

// ---------------------------------------------------------------- run / pause / reset / stop

// What Reset starts again: the code and circuit as they were when Run was pressed.
let runSnapshot = null;    // { files, circuit } (JSON) of the current run
let speedText = '100%';
let resetHeld = false;     // the board's own reset button is held down

const sourceFiles = () => Object.fromEntries(Object.entries(project.files).filter(([name]) => SOURCE_FILE.test(name)));
// The circuit as the simulation sees it: part positions and wire routes don't matter.
const circuitKey = (d) => JSON.stringify([d?.parts?.map((p) => [p.id, p.type, p.attrs ?? {}]), d?.connections?.map((c) => [c[0], c[1]])]);

function setRunButton(state) {
  blocksEditor?.setRunning(state);
  for (const button of [ui.run, ui.phoneRun]) {
    button.classList.toggle('busy', state === 'busy');
    button.classList.toggle('running', state === 'running');
  }
  // Wires can't be edited during a run; let clicks reach parts under them (a wire may cross a button).
  document.getElementById('canvas').classList.toggle('sim-running', state === 'running');
  const label = state === 'running' ? 'Stop the simulation' : 'Start the simulation';
  ui.run.title = `${label} (Ctrl+Enter)`;
  ui.run.setAttribute('aria-label', label);
  ui.phoneRun.setAttribute('aria-label', label);
  ui.phoneRun.querySelector('.phone-run-label').textContent = state === 'running' ? 'Stop' : state === 'busy' ? 'Compiling' : 'Run';
  ui.pause.hidden = state !== 'running';
  ui.reset.hidden = state !== 'running';
  ui.history.hidden = state !== 'idle';
}

// Pause button and speed readout: "Paused", or the speed measured while running.
function showPaused() {
  const paused = !!loop?.paused;
  ui.pause.classList.toggle('paused', paused);
  const label = paused ? 'Resume the simulation' : 'Pause the simulation';
  ui.pause.title = `${label} (Ctrl+.)`;
  ui.pause.setAttribute('aria-label', label);
  ui.simSpeed.textContent = paused ? 'Paused' : speedText;
  ui.simSpeed.classList.toggle('paused', paused);
}

function stopSimulation(message) {
  const ranFor = sim ? sim.timeMs : 0;
  loop?.stop();
  loop = null;
  sim?.stop();
  sim = null;
  sound.silence();
  resetParts();
  for (const target of heldKeys.values()) target.release();
  heldKeys.clear();
  resetHeld = false;
  runSnapshot = null;
  ui.simInfo.hidden = true;
  hideControls();
  controlValues.clear();
  setRunButton('idle');
  renderWarnings(diagramWarnings());
  renderProps();
  if (message) setStatus(message.replace('{t}', (ranFor / 1000).toFixed(1)));
}

function toggleRun() {
  if (sim) stopSimulation('Stopped at {t} s');
  else run();
}

// Pause freezes simulated time: the circuit keeps showing what it showed. Resume carries on from there.
function togglePause() {
  if (!sim || !loop) return;
  if (loop.paused) {
    loop.resume();
    setStatus(`Running · resumed at ${(sim.timeMs / 1000).toFixed(1)} s`, 'ok');
  } else {
    loop.pause();
    sound.silence();
    lastInfoAt = 0;
    renderFrame();   // the time readout shows the exact moment it paused
    setStatus(`Paused at ${(sim.timeMs / 1000).toFixed(1)} s`);
  }
  showPaused();
}

// Reset: the same firmware starts again from the beginning, like pressing the board's reset
// button. Nothing is compiled: code or circuit changes made since Run need Stop and Run.
// EEPROM, the DS1307 clock and the microSD card keep their contents (see resetSimulation).
function resetRun() {
  if (!sim) return;
  resetHeld = false;
  const changed = !!runSnapshot && (JSON.stringify(sourceFiles()) !== runSnapshot.files || circuitKey(diagram) !== runSnapshot.circuit);
  loop?.stop();
  loop = null;
  try {
    sim = resetSimulation(sim);
  } catch (err) {
    stopSimulation();
    setStatus(`Could not reset: ${err.message}`, 'error');
    return;
  }
  sound.silence();
  resetParts();
  startLoop();
  setStatus(changed ? 'Reset · still the code and circuit from when you pressed Run: Stop and Run to use your changes'
    : `Reset · ${projectLanguage() === 'micropython' ? 'main.py' : 'the sketch'} starts again`, 'ok');
}

// The board's own reset button: the Arduino halts while it is held and starts again on release.
function holdReset() {
  if (!sim || resetHeld) return;
  resetHeld = true;
  loop?.pause();
  sound.silence();
  setStatus('Reset button held: the Arduino is halted');
}

function releaseReset() {
  if (resetHeld) resetRun();
}

// Start real time on `sim`, after giving it the parts' current settings.
function startLoop() {
  // The circuit that runs (a reset keeps the one from when Run was pressed).
  const changed = !!runSnapshot && circuitKey(diagram) !== runSnapshot.circuit;
  renderWarnings([...sim.warnings, ...wiringIssues(sim.options.diagram),
    ...(changed ? ['The circuit changed: restart the simulation to use it.'] : [])]);
  for (const [id, elm] of partEls) {
    const part = diagram?.parts.find((p) => p.id === id);
    if (/^wokwi-pushbutton/.test(elm.tagName.toLowerCase()) && elm.pressed) sim.input(id, { type: 'press' });
    const start = part && initialInput(elm, part);
    if (start) sim.input(id, start);
  }
  // Sensor settings made during this run (temperature, distance…): a reset doesn't change the room.
  for (const [key, value] of controlValues) {
    const cut = key.lastIndexOf(':');
    sim.input(key.slice(0, cut), { type: key.slice(cut + 1), value });
  }
  loop = new RealtimeLoop(sim, {
    onFrame: renderFrame,
    onStats: ({ speed }) => {
      const pct = Math.round(speed * 100);
      speedText = `${pct}%`;
      ui.simSpeed.classList.toggle('slow', pct < 90);
      showPaused();
    },
  });
  speedText = '100%';
  ui.simSpeed.classList.remove('slow');
  ui.simInfo.hidden = false;
  setRunButton('running');
  showPaused();
  loop.start();
}

async function run() {
  if (!project || compiling) return;
  if (phone.matches) showPane('circuit');   // the run, its Serial output and compile errors are there
  stopSimulation();
  if (usesBlocks()) blocksEditor?.flush();   // the latest blocks, not the ones from a moment ago
  cancelWire();
  select(null);
  closeMenus();
  if (!diagram) {
    setStatus('diagram.json is not valid: fix it first', 'error');
    return;
  }
  // A short circuit or a reversed supply would damage a real board: don't run it (shown in red).
  const errors = wiringIssues(diagram).filter((i) => i.level === 'error');
  if (errors.length) {
    setStatus(blockedStatus(errors), 'error');
    return;
  }
  sound.unlock();   // browsers allow audio only after a click or key press
  if (projectLanguage() === 'micropython') { await runMicroPython(); return; }
  const token = loadToken;
  const files = sourceFiles();
  compiling = true;
  setRunButton('busy');
  ui.overlay.textContent = 'Compiling…';
  ui.overlay.hidden = false;
  setStatus(`Compiling ${project.meta.name}…`);
  const board = boardKey();
  if (project.kind === 'mine' && Object.keys(project.files).some(isFileEdited)) saveNow().catch(showError);
  let result;
  try {
    // The project's own libraries/ folder and Wokwi's "__fakeRamSize" board attribute. The online
    // version runs firmware built in advance for exactly this code, or asks its online compiler.
    result = await backend.compile({
      files, board, project: project.kind === 'example' ? project.slug : undefined, fakeRamSize: fakeRamSize(diagram.parts.find((p) => BOARDS[p.type])),
    }, {
      onWait: (text) => {
        if (token !== loadToken) return;
        ui.overlay.textContent = text;
        setStatus(text);
      },
    });
  } finally {
    compiling = false;
    ui.overlay.hidden = true;
    setRunButton('idle');
  }
  if (token !== loadToken) return;   // another project was opened meanwhile
  if (!result.ok) {
    ui.serial.textContent = result.log || 'Compilation failed.';
    showMonitor('error');
    if (result.title) ui.monitorTitle.textContent = result.title;
    if (result.unavailable) {
      if (!result.title) ui.monitorTitle.textContent = 'Online demo: no compiler';
      setStatus(compileUrl ? 'The online compiler did not answer: see the panel below the circuit' : 'Compiling needs the local version: see the panel below the circuit', 'error');
    } else if (result.title === 'Online compiler') {
      setStatus('The online compiler could not compile it now: see the panel below the circuit', 'error');
    } else {
      setStatus('Compilation failed: see the panel below the circuit', 'error');
    }
    return;
  }

  ui.serial.textContent = '';
  serialBuffer = '';
  if (ui.monitor.classList.contains('error')) hideMonitor();
  try {
    const sdFiles = await sdCardFiles(project);
    if (token !== loadToken) return;
    sim = new Simulation({ hex: result.hex, diagram, onSerial: appendSerial, sdFiles });
  } catch (err) {
    sim = null;
    setStatus(`Could not start: ${err.message}`, 'error');
    return;
  }
  runSnapshot = { files: JSON.stringify(files), circuit: circuitKey(diagram) };
  startLoop();
  const took = `${((result.ms ?? 0) / 1000).toFixed(1)} s`;
  setStatus(result.precompiled ? 'Running · firmware built in advance (online version)'
    : result.online ? `Running · compiled online in ${took}` : `Running · compiled in ${took}`, 'ok');
}

// MicroPython boards: nothing to compile. The firmware (fetched once) starts and main.py is
// typed into it over USB serial (src/sim/pico.mjs).
let picoFiles = null;
function loadPicoFiles() {
  const get = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  };
  picoFiles ??= Promise.all([get(PICO_FIRMWARE.bootrom), get(PICO_FIRMWARE.firmware)])
    .then(([bootrom, firmware]) => ({ bootrom, firmware }))
    .catch((err) => { picoFiles = null; throw err; });
  return picoFiles;
}

async function runMicroPython() {
  const token = loadToken;
  const files = sourceFiles();
  if (project.kind === 'mine' && Object.keys(project.files).some(isFileEdited)) saveNow().catch(showError);
  let firmware;
  setRunButton('busy');
  ui.overlay.textContent = 'Loading MicroPython…';
  ui.overlay.hidden = false;
  try {
    firmware = await loadPicoFiles();
  } catch (err) {
    setStatus(`Could not load the MicroPython firmware: ${err.message}`, 'error');
    return;
  } finally {
    ui.overlay.hidden = true;
    setRunButton('idle');
  }
  if (token !== loadToken) return;
  ui.serial.textContent = '';
  serialBuffer = '';
  if (ui.monitor.classList.contains('error')) hideMonitor();
  showMonitor('serial');
  try {
    sim = new Simulation({ diagram, pico: { ...firmware, program: files['main.py'] ?? '' }, onSerial: appendSerial });
  } catch (err) {
    sim = null;
    setStatus(`Could not start: ${err.message}`, 'error');
    return;
  }
  runSnapshot = { files: JSON.stringify(files), circuit: circuitKey(diagram) };
  startLoop();
  setStatus(`Running main.py · ${PICO_FIRMWARE.version}, nothing to compile`, 'ok');
}

ui.run.addEventListener('click', toggleRun);
ui.pause.addEventListener('click', togglePause);
ui.reset.addEventListener('click', resetRun);

init().catch(showError);
