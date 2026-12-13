// Drawings of breakout modules that @wokwi/elements doesn't include, drawn
// from the physical modules' shape and pinouts (own artwork):
//   rel-ssd1306        0.96" 128x64 I2C OLED (pins GND VCC SCL SDA on top)
//   rel-tm1637         TM1637 4-digit 7-segment module (pins CLK DIO VCC GND on the right)
//   rel-max7219-matrix chain of 8x8 LED matrices (inputs on the right, outputs on the left)
//   rel-ili9341-cap-touch 2.8" 240x320 TFT with capacitive touch (11-pin header at the bottom)
// Each exposes `pinInfo` like the @wokwi/elements parts. The simulation sets
// `pixels` / `segments` + `colon` to show what the chip displays.

const PITCH = 9.6;              // 0.1 inch at 96 px per inch
const pin = (name, x, y) => ({ name, x, y, number: 0, signals: [] });
// A header pin: black plastic square with a gold pin, titled with its name.
const header = (pins) => pins.map((p) => `<g><title>${p.name}</title><rect x="${p.x - 3}" y="${p.y - 3}" width="6" height="6" fill="#111"/>`
  + `<circle cx="${p.x}" cy="${p.y}" r="1.7" fill="#d6b45a"/></g>`).join('');

function shadow(el, css, html) {
  const root = el.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>:host { display: block; position: relative; } svg, canvas { display: block; } ${css}</style>${html}`;
  return root;
}

// ---------------------------------------------------------------- SSD1306 OLED

const OLED = { w: 105, h: 100, glass: { x: 6, y: 21, w: 93, h: 58 }, screen: { x: 11.5, y: 27, w: 82, h: 41 } };
const OLED_PINS = ['GND', 'VCC', 'SCL', 'SDA'].map((name, i) => pin(name, OLED.w / 2 + (i - 1.5) * PITCH, 6));

class Ssd1306Element extends HTMLElement {
  get pinInfo() { return OLED_PINS; }

  connectedCallback() {
    if (this.shadowRoot) return;
    const { w, h, glass, screen } = OLED;
    const hole = (x, y) => `<circle cx="${x}" cy="${y}" r="3.4" fill="#2b2b2b" stroke="#c9c9c9" stroke-width="1.2"/>`;
    const root = shadow(this, `:host { width: ${w}px; height: ${h}px; } canvas { position: absolute; left: ${screen.x}px; top: ${screen.y}px;
      width: ${screen.w}px; height: ${screen.h}px; image-rendering: pixelated; }`, `
      <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
        <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="3" fill="#18355c" stroke="#0e2340"/>
        ${hole(6, 6)}${hole(w - 6, 6)}${hole(6, h - 6)}${hole(w - 6, h - 6)}
        ${header(OLED_PINS)}
        ${OLED_PINS.map((p) => `<text x="${p.x}" y="12" text-anchor="middle" font-size="3.4" font-family="Arial" fill="#e6e6e6">${p.name}</text>`).join('')}
        <rect x="${glass.x}" y="${glass.y}" width="${glass.w}" height="${glass.h}" rx="1" fill="#0b0b0b" stroke="#333"/>
        <rect x="${w / 2 - 14}" y="${glass.y + glass.h}" width="28" height="9" fill="#9a7b3c" opacity="0.85"/>
      </svg>
      <canvas width="128" height="64"></canvas>`);
    this.ctx = root.querySelector('canvas').getContext('2d');
    this.image = this.ctx.createImageData(128, 64);
    this.pixels = null;
  }

  set pixels(p) {
    this._pixels = p;
    if (!this.ctx) return;
    const d = this.image.data;
    for (let i = 0; i < 128 * 64; i++) {
      const on = p?.[i];
      d[i * 4] = on ? 0xd8 : 0x0b; d[i * 4 + 1] = on ? 0xf0 : 0x0b; d[i * 4 + 2] = on ? 0xff : 0x0d; d[i * 4 + 3] = 255;
    }
    this.ctx.putImageData(this.image, 0, 0);
  }

  get pixels() { return this._pixels; }
}

// ---------------------------------------------------------------- TM1637 display

const TM = { w: 150, h: 58 };
const TM_PINS = ['CLK', 'DIO', 'VCC', 'GND'].map((name, i) => pin(name, TM.w - 5, TM.h / 2 + (i - 1.5) * PITCH));

// One digit: segments a-g as polygons in a 20 x 34 box, slanted like real displays.
const SEG = {
  a: 'M5 1 L17 1 L15 4 L7 4 Z', b: 'M17.5 1.5 L16.6 16 L14 14.5 L15 4.5 Z', c: 'M16.4 18 L15.5 32.5 L13 29.5 L13.9 19.5 Z',
  d: 'M3 33 L15 33 L12.5 30 L4.5 30 Z', e: 'M2.6 18 L5 19.5 L4.3 29.5 L1.6 32.5 Z', f: 'M3.4 1.5 L6.3 4.5 L5.5 14.5 L2.8 16 Z',
  g: 'M3.5 17 L5.8 15.4 L14.2 15.4 L16 17 L13.8 18.6 L5.4 18.6 Z',
};

class Tm1637Element extends HTMLElement {
  get pinInfo() { return TM_PINS; }

  static get observedAttributes() { return ['color']; }

  connectedCallback() {
    if (this.shadowRoot) return;
    const { w, h } = TM;
    const digits = [0, 1, 2, 3].map((d) => {
      const x = 12 + d * 29 + (d >= 2 ? 6 : 0);
      return `<g transform="translate(${x} 12)">${Object.entries(SEG).map(([s, path]) => `<path data-d="${d}" data-s="${s}" d="${path}"/>`).join('')}</g>`;
    }).join('');
    const root = shadow(this, `:host { width: ${w}px; height: ${h}px; }`, `
      <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
        <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="2" fill="#1b5d34" stroke="#0f3a20"/>
        <rect x="6" y="6" width="${w - 26}" height="${h - 12}" rx="1.5" fill="#1a1a1a"/>
        ${digits}
        <circle data-colon="1" cx="${12 + 2 * 29 + 1}" cy="23" r="1.6"/><circle data-colon="1" cx="${12 + 2 * 29}" cy="35" r="1.6"/>
        ${header(TM_PINS)}
        ${TM_PINS.map((p) => `<text x="${p.x - 6}" y="${p.y + 1.6}" text-anchor="end" font-size="4.6" font-family="Arial" fill="#e6e6e6">${p.name}</text>`).join('')}
      </svg>`);
    this.svg = root.querySelector('svg');
    this.render();
  }

  set segments(v) { this._segments = v; this.render(); }
  get segments() { return this._segments ?? [0, 0, 0, 0]; }
  set colon(v) { this._colon = !!v; this.render(); }
  get colon() { return !!this._colon; }

  render() {
    if (!this.svg) return;
    const on = this.getAttribute('color') || 'red';
    const off = '#3a1414';
    const bits = { a: 0, b: 1, c: 2, d: 3, e: 4, f: 5, g: 6 };
    // Segments a-g are bits 0-6. Bit 7 of digit 2 drives the colon (colon-type module, no decimal points).
    for (const el of this.svg.querySelectorAll('[data-s]')) {
      const byte = this.segments[Number(el.dataset.d)] ?? 0;
      el.setAttribute('fill', (byte >> bits[el.dataset.s]) & 1 ? on : off);
    }
    for (const el of this.svg.querySelectorAll('[data-colon]')) el.setAttribute('fill', this.colon ? on : off);
  }
}

// ---------------------------------------------------------------- MAX7219 matrix

const UNIT = 74;
const EDGE = 12;
const MATRIX_IN = ['V+', 'GND', 'DIN', 'CS', 'CLK'];
const MATRIX_OUT = ['V+.2', 'GND.2', 'DOUT', 'CS.2', 'CLK.2'];

class Max7219Element extends HTMLElement {
  static get observedAttributes() { return ['chain', 'color']; }

  get chain() { return Math.max(1, Math.min(16, Number.parseInt(this.getAttribute('chain') ?? '1', 10) || 1)); }

  get pinInfo() {
    const w = EDGE * 2 + UNIT * this.chain;
    const y = (i) => UNIT / 2 + (i - 2) * PITCH;
    return [...MATRIX_IN.map((n, i) => pin(n, w - 5, y(i))), ...MATRIX_OUT.map((n, i) => pin(n, 5, y(i)))];
  }

  connectedCallback() {
    if (this.shadowRoot) return;
    const chain = this.chain;
    const w = EDGE * 2 + UNIT * chain;
    const pins = this.pinInfo;
    const units = Array.from({ length: chain }, (_, i) => `<rect x="${EDGE + i * UNIT + 1}" y="1" width="${UNIT - 2}" height="${UNIT - 2}" rx="2" fill="#151515"/>`).join('');
    const root = shadow(this, `:host { width: ${w}px; height: ${UNIT}px; } canvas { position: absolute; left: ${EDGE}px; top: 0; width: ${UNIT * chain}px; height: ${UNIT}px; }`, `
      <svg width="${w}" height="${UNIT}" viewBox="0 0 ${w} ${UNIT}">
        <rect x="0" y="0" width="${w}" height="${UNIT}" rx="2" fill="#1d4f8f"/>
        ${units}
        ${header(pins)}
      </svg>
      <canvas width="${UNIT * chain * 2}" height="${UNIT * 2}"></canvas>`);
    this.ctx = root.querySelector('canvas').getContext('2d');
    this.render();
  }

  set pixels(p) { this._pixels = p; this.render(); }
  get pixels() { return this._pixels; }

  render() {
    const ctx = this.ctx;
    if (!ctx) return;
    const chain = this.chain;
    const width = 8 * chain;
    const on = this.getAttribute('color') || '#ff2a2a';
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const pitch = (UNIT - 6) / 8;
    for (let unit = 0; unit < chain; unit++) {
      for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
          const lit = this._pixels?.[row * width + unit * 8 + col];
          ctx.beginPath();
          ctx.arc((unit * UNIT + 3 + pitch * (col + 0.5)) * 2, (3 + pitch * (row + 0.5)) * 2, pitch * 0.78, 0, Math.PI * 2);
          ctx.fillStyle = lit ? on : '#3b1515';
          ctx.fill();
        }
      }
    }
  }
}

// ---------------------------------------------------------------- ILI9341 2.8" cap-touch display

// Board about 50 x 86 mm like the 2.8" cap-touch breakouts; 43.2 x 57.6 mm active area.
// One 11-pin header along the bottom (SPI display pins, then the touch controller's I2C).
const TFT = { w: 190, h: 326, screen: { x: 13.4, y: 30, w: 163.2, h: 217.6 } };
const TFT_PIN_NAMES = ['VCC', 'GND', 'CS', 'RST', 'D/C', 'MOSI', 'SCK', 'LED', 'MISO', 'SCL', 'SDA'];
const TFT_PINS = TFT_PIN_NAMES.map((name, i) => pin(name, 38.78 + i * PITCH, 316));

class Ili9341CapTouchElement extends HTMLElement {
  get pinInfo() { return TFT_PINS; }

  connectedCallback() {
    if (this.shadowRoot) return;
    const { w, h, screen } = TFT;
    const hole = (x, y) => `<circle cx="${x}" cy="${y}" r="4" fill="#2b2b2b" stroke="#c9c9c9" stroke-width="1.2"/>`;
    const root = shadow(this, `:host { width: ${w}px; height: ${h}px; } canvas { position: absolute; left: ${screen.x}px; top: ${screen.y}px;
      width: ${screen.w}px; height: ${screen.h}px; image-rendering: pixelated; cursor: crosshair; touch-action: none; }`, `
      <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
        <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="4" fill="#1d1d1f" stroke="#0a0a0a"/>
        ${hole(7, 7)}${hole(w - 7, 7)}${hole(7, h - 7)}${hole(w - 7, h - 7)}
        <rect x="${screen.x - 6}" y="${screen.y - 8}" width="${screen.w + 12}" height="${screen.h + 22}" rx="2" fill="#0c0c0d" stroke="#3a3a3c"/>
        <text x="${w / 2}" y="${screen.y + screen.h + 10}" text-anchor="middle" font-size="5" font-family="Arial" fill="#8e8e93">2.8" TFT  ILI9341 + FT6206 capacitive touch</text>
        <rect x="${w / 2 - 30}" y="${screen.y + screen.h + 16}" width="60" height="14" fill="#9a7b3c" opacity="0.8"/>
        ${header(TFT_PINS)}
        ${TFT_PINS.map((p) => `<text x="${p.x}" y="${p.y - 6}" text-anchor="middle" font-size="3.4" font-family="Arial" fill="#e6e6e6">${p.name}</text>`).join('')}
      </svg>
      <canvas width="240" height="320"></canvas>`);
    const canvas = root.querySelector('canvas');
    this.ctx = canvas.getContext('2d');
    this.image = this.ctx.createImageData(240, 320);
    this.clear();
    // Mouse/pen/finger on the glass -> touch events in screen pixels (0..239, 0..319).
    const at = (e) => ({ x: (e.offsetX / screen.w) * 240, y: (e.offsetY / screen.h) * 320 });
    let down = false;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      down = true;
      canvas.setPointerCapture(e.pointerId);
      e.stopPropagation();
      this.dispatchEvent(new CustomEvent('touch', { detail: at(e) }));
    });
    canvas.addEventListener('pointermove', (e) => { if (down) this.dispatchEvent(new CustomEvent('touch', { detail: at(e) })); });
    const up = () => { if (!down) return; down = false; this.dispatchEvent(new CustomEvent('release')); };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  }

  clear() {
    if (!this.ctx) return;
    this.image.data.fill(0);
    for (let i = 3; i < this.image.data.length; i += 4) this.image.data[i] = 255;
    this.ctx.putImageData(this.image, 0, 0);
  }

  // state: { pixels: Uint16Array(240*320) RGB565, on, inverted, scroll }
  show(state) {
    if (!this.ctx) return;
    if (!state?.on) { this.clear(); return; }
    const d = this.image.data;
    const px = state.pixels;
    const scroll = state.scroll ?? 0;
    for (let y = 0; y < 320; y++) {
      const row = ((y + scroll) % 320) * 240;
      for (let x = 0; x < 240; x++) {
        let c = px[row + x];
        if (state.inverted) c = ~c & 0xffff;
        const o = (y * 240 + x) * 4;
        d[o] = ((c >> 11) & 0x1f) * 255 / 31;
        d[o + 1] = ((c >> 5) & 0x3f) * 255 / 63;
        d[o + 2] = (c & 0x1f) * 255 / 31;
      }
    }
    this.ctx.putImageData(this.image, 0, 0);
  }
}

if (!customElements.get('rel-ssd1306')) customElements.define('rel-ssd1306', Ssd1306Element);
if (!customElements.get('rel-ili9341-cap-touch')) customElements.define('rel-ili9341-cap-touch', Ili9341CapTouchElement);
if (!customElements.get('rel-tm1637')) customElements.define('rel-tm1637', Tm1637Element);
if (!customElements.get('rel-max7219-matrix')) customElements.define('rel-max7219-matrix', Max7219Element);
