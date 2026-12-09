// Drag-and-drop block editor (Blockly) for the user's own projects: categories
// on the left, the workspace in the middle, the Arduino code made from the
// blocks in the Code Panel on the right, and Launch / zoom / undo below.
// Loaded on demand (a separate chunk), only when a blocks project is opened.

import * as Blockly from 'blockly/core';
import 'blockly/blocks';
import * as En from 'blockly/msg/en';
import {
  COLOURS, blockStyles, categoryIcon, defineArduinoBlocks, setBlocksBoard, starterBlocks,
  toolbox,
} from '../src/blocks/blocks.mjs';
import { codeFromBlocks, createArduinoGenerator } from '../src/blocks/generator.mjs';
import { createCodeView } from './editor.mjs';

Blockly.setLocale(En);
defineArduinoBlocks(Blockly);
const generator = createArduinoGenerator(Blockly);

const START_SCALE = 0.95;
const theme = Blockly.Theme.defineTheme('rel-blocks', {
  base: Blockly.Themes.Classic,
  blockStyles: blockStyles(),
  componentStyles: {
    workspaceBackgroundColour: '#ffffff',
    toolboxBackgroundColour: '#ffffff',
    toolboxForegroundColour: '#333333',
    flyoutBackgroundColour: '#f2f3f5',
    flyoutOpacity: 0.97,
    scrollbarColour: '#c9c9c9',
    insertionMarkerColour: '#000000',
    insertionMarkerOpacity: 0.25,
  },
  fontStyle: { family: '"Segoe UI", system-ui, sans-serif', weight: '600', size: 11 },
  startHats: true,
});

// Category colours and icons for the toolbox buttons (see style.css).
const style = document.createElement('style');
style.textContent = Object.keys(COLOURS)
  .map((key) => `.rel-cat-${key} { --cat: ${COLOURS[key]}; --glyph: ${JSON.stringify(categoryIcon(key))}; }`).join('\n');
document.head.append(style);

export { starterBlocks };
export const codeFor = (state) => codeFromBlocks(Blockly, generator, state);
export const stateText = (state) => `${JSON.stringify(state, null, 2)}\n`;

const ICONS = {
  launch: '<path d="M14.5 3.5c3 0 5.6.4 6 .5.1.4.5 3 .5 6 0 3.6-2.6 6.6-6 9.4l-.5 3.1-3.4-2.4-1.6-1.6-1.6-1.6-2.4-3.4 3.1-.5c2.8-3.4 5.8-6 9.4-6zm.5 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6.2 15.6l2.2 2.2c-1.2 1.6-3.2 2.4-5.4 2.7.3-2.2 1.1-4.2 2.7-5.4z" fill="currentColor"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/>',
  zoomIn: '<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15.5 15.5 20 20M10.5 7.5v6M7.5 10.5h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  zoomOut: '<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15.5 15.5 20 20M7.5 10.5h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  reset: '<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15.5 15.5 20 20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8 9.2a3 3 0 1 1 .2 3.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M7.2 7.4v2.4h2.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  fit: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  undo: '<path d="M9 7 4.5 11.5 9 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 11.5h9a5 5 0 0 1 0 10h-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  redo: '<path d="M15 7l4.5 4.5L15 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 11.5h-9a5 5 0 0 0 0 10h3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2" fill="currentColor"/><path d="m6.5 9 3 3-3 3M11.5 15.5h5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 20h6M12 16v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
};
const icon = (name, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${ICONS[name]}</svg>`;

function button(className, title, html, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = html;
  b.addEventListener('click', onClick);
  return b;
}

export class BlocksEditor {
  constructor(root, { onChange, onLaunch, onTerminal, onSave, compact = () => false }) {
    this.root = root;
    this.onChange = onChange;
    this.compact = compact;   // phone layout: the Code Panel covers the blocks, so it starts closed
    this.timer = null;
    this.needsCentre = true;

    const area = Object.assign(document.createElement('div'), { className: 'blocks-area' });
    const host = Object.assign(document.createElement('div'), { className: 'blocks-host' });
    this.launch = button('blocks-launch', 'Launch: compile and run on the simulated Arduino (Ctrl+Enter)', `${icon('launch', 24)}<span>Launch</span>`, () => onLaunch());
    const bar = Object.assign(document.createElement('div'), { className: 'blocks-bar' });
    bar.append(
      this.launch,
      button('round', 'Zoom in', icon('zoomIn'), () => this.workspace.zoomCenter(1)),
      button('round', 'Zoom out', icon('zoomOut'), () => this.workspace.zoomCenter(-1)),
      button('round', 'Reset zoom', icon('reset'), () => { this.workspace.setScale(START_SCALE); this.workspace.scrollCenter(); }),
      button('round', 'Fit all blocks in view', icon('fit'), () => this.workspace.zoomToFit()),
      button('round', 'Undo (Ctrl+Z)', icon('undo'), () => this.workspace.undo(false)),
      button('round', 'Redo (Ctrl+Y)', icon('redo'), () => this.workspace.undo(true)),
    );
    // Terminal sits at the foot of the Code Panel, or of the workspace while the panel is hidden.
    this.terminal = button('blocks-terminal', 'Terminal: what the Arduino prints (Serial Monitor)',
      `<span class="term-left">${icon('monitor')}</span><span class="term-label">Terminal</span>${icon('terminal', 26)}`, () => onTerminal());
    this.toggle = button('code-toggle', '', '', () => this.setPanel(this.panel.hidden));
    area.append(host, bar, this.toggle);
    this.area = area;

    // Code Panel: the Arduino code made from the blocks (read-only).
    this.panel = Object.assign(document.createElement('aside'), { className: 'code-panel' });
    const head = Object.assign(document.createElement('div'), { className: 'code-panel-head' });
    head.append(Object.assign(document.createElement('span'), { className: 'code-panel-title', textContent: 'Code Panel' }));
    const copy = button('code-copy', 'Copy the code', 'Copy', async () => {
      await navigator.clipboard?.writeText(this.codeView.text()).catch(() => {});
      copy.textContent = 'Copied';
      setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
    });
    const sub = Object.assign(document.createElement('div'), { className: 'code-panel-sub', textContent: 'Preview: Arduino code' });
    sub.append(copy);
    const codeHost = Object.assign(document.createElement('div'), { className: 'code-panel-code' });
    this.panel.append(head, sub, codeHost);
    this.codeView = createCodeView(codeHost);
    root.append(area, this.panel);
    this.setPanel(!compact() && localStorage.getItem('rel-simulator:code-panel') !== 'closed');

    this.workspace = Blockly.inject(host, {
      toolbox: toolbox(),
      theme,
      renderer: 'zelos',
      media: '/dist/blockly-media/',
      trashcan: false,   // drag a block onto the categories (or press Delete) to remove it
      sounds: true,
      maxInstances: { arduino_program: 1 },
      grid: { spacing: 24, length: 2, colour: '#c9c9c9', snap: true },
      zoom: { controls: false, wheel: true, startScale: START_SCALE, maxScale: 2.5, minScale: 0.35, scaleSpeed: 1.15, pinch: true },
      move: { scrollbars: true, drag: true, wheel: false },
    });
    this.workspace.addChangeListener(Blockly.Events.disableOrphans);
    this.workspace.addChangeListener((e) => {
      if (e.isUiEvent || this.loading) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), 120);
    });
    new ResizeObserver(() => { if (!root.hidden) Blockly.svgResize(this.workspace); }).observe(host);
    root.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave(); }
    });
  }

  setPanel(open) {
    this.panel.hidden = !open;
    this.toggle.textContent = open ? '›' : '‹';
    this.toggle.title = open ? 'Hide the Code Panel' : 'Show the Code Panel';
    this.toggle.setAttribute('aria-label', this.toggle.title);
    this.root.classList.toggle('panel-closed', !open);
    (open ? this.panel : this.area).append(this.terminal);
    if (!this.compact()) localStorage.setItem('rel-simulator:code-panel', open ? 'open' : 'closed');
    if (this.workspace) requestAnimationFrame(() => Blockly.svgResize(this.workspace));
  }

  // Load blocks.json (text); falls back to the starter blocks when it is missing or broken.
  load(text, board) {
    setBlocksBoard(board);
    let state;
    try {
      state = JSON.parse(text);
    } catch {
      state = starterBlocks();
    }
    this.loading = true;
    Blockly.Events.disable();
    try {
      this.workspace.clear();
      Blockly.serialization.workspaces.load(state, this.workspace);
    } catch (err) {
      console.error(err);
      this.workspace.clear();
      Blockly.serialization.workspaces.load(starterBlocks(), this.workspace);
    } finally {
      Blockly.Events.enable();
      this.loading = false;
    }
    this.workspace.clearUndo();
    this.workspace.setScale(START_SCALE);
    this.needsCentre = true;
    if (!this.root.hidden) this.shown();
    this.flush();
  }

  // The editor became visible: fit the SVG to its box (it has no size while hidden).
  shown() {
    if (!this.area.offsetWidth) return;   // still hidden (e.g. the phone layout shows the circuit): again when shown
    Blockly.svgResize(this.workspace);
    if (this.needsCentre) {
      this.needsCentre = false;
      const top = this.workspace.getTopBlocks(true)[0];
      if (top) this.workspace.scroll(40 - top.getRelativeToSurfaceXY().x * this.workspace.scale, 30 - top.getRelativeToSurfaceXY().y * this.workspace.scale);
    }
  }

  setBoard(board) {
    setBlocksBoard(board);
  }

  // Make the code now (instead of after the short pause following an edit).
  flush() {
    clearTimeout(this.timer);
    const code = generator.workspaceToCode(this.workspace);
    this.codeView.setText(code);
    this.onChange(stateText(Blockly.serialization.workspaces.save(this.workspace)), code);
  }

  setRunning(state) {
    const running = state === 'running';
    this.launch.classList.toggle('running', running);
    this.launch.classList.toggle('busy', state === 'busy');
    this.launch.innerHTML = running ? `${icon('stop', 22)}<span>Stop</span>` : `${icon('launch', 24)}<span>${state === 'busy' ? 'Compiling…' : 'Launch'}</span>`;
    this.launch.title = running ? 'Stop the simulation (Ctrl+Enter)' : 'Launch: compile and run on the simulated Arduino (Ctrl+Enter)';
  }
}
