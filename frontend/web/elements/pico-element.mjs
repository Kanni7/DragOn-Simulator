// Raspberry Pi Pico, drawn from the board's datasheet: a 21 x 51 mm board with the micro-USB
// connector at the top and 20 pins down each long edge at 2.54 mm (pin 1 top left, pin 40 top
// right). Own artwork. Pin names follow the datasheet's pinout; ground pins are numbered
// GND.1-GND.7 from the top of the header, and pin 33 is AGND. Exposes `pinInfo` like the
// @wokwi/elements parts; `led` lights the on-board LED (GP25).

const MM = 96 / 25.4;                       // px per mm
const W = 21 * MM;
const H = 51 * MM;
const PITCH = 2.54 * MM;
// Pin centres from each long edge: 1.2 mm (the datasheet's holes are 1.61 mm in), so that every pin is
// nearer the side than the top or bottom and wires leave it sideways (main.mjs exitDirection()).
const COLUMN_X = 1.2 * MM;
const FIRST_Y = 1.37 * MM;                 // pins 1 and 40, from the top edge

const LEFT = ['GP0', 'GP1', 'GND.1', 'GP2', 'GP3', 'GP4', 'GP5', 'GND.2', 'GP6', 'GP7',
  'GP8', 'GP9', 'GND.3', 'GP10', 'GP11', 'GP12', 'GP13', 'GND.4', 'GP14', 'GP15'];   // pins 1-20
const RIGHT = ['VBUS', 'VSYS', 'GND.7', '3V3_EN', '3V3', 'ADC_VREF', 'GP28', 'AGND', 'GP27', 'GP26',
  'RUN', 'GP22', 'GND.6', 'GP21', 'GP20', 'GP19', 'GP18', 'GND.5', 'GP17', 'GP16'];   // pins 40-21

const PIN_INFO = [
  ...LEFT.map((name, i) => ({ name, number: i + 1, x: COLUMN_X, y: FIRST_Y + i * PITCH, signals: [] })),
  ...RIGHT.map((name, i) => ({ name, number: 40 - i, x: W - COLUMN_X, y: FIRST_Y + i * PITCH, signals: [] })),
];

const label = (name) => name.replace(/\.\d+$/, '');
const f = (n) => n.toFixed(2);

function drawing() {
  const holes = PIN_INFO.map(({ name, number, x, y }) => {
    const ground = /GND/.test(name);
    return `<g><title>${label(name)} (pin ${number})</title>`
      + `<rect x="${f(x - 3.2)}" y="${f(y - 3.2)}" width="6.4" height="6.4" rx="${ground ? 0.6 : 3.2}" fill="#d8b04a"/>`
      + `<circle cx="${f(x)}" cy="${f(y)}" r="1.6" fill="#24301f"/></g>`;
  }).join('');
  const names = PIN_INFO.map(({ name, x, y }) => {
    const left = x < W / 2;
    return `<text x="${f(left ? x + 5 : x - 5)}" y="${f(y + 1.3)}" text-anchor="${left ? 'start' : 'end'}">${label(name)}</text>`;
  }).join('');
  const cx = W / 2;
  return `
    <rect x="0.4" y="0.4" width="${f(W - 0.8)}" height="${f(H - 0.8)}" rx="2.5" fill="#1d7240" stroke="#0f4d29" stroke-width="0.8"/>
    <rect x="${f(cx - 15)}" y="0" width="30" height="20" rx="1.2" fill="#c8ccd0" stroke="#8b9096" stroke-width="0.6"/>
    <rect x="${f(cx - 11)}" y="3" width="22" height="7" rx="1" fill="#a6abb1"/>
    <rect class="led" x="${f(cx - 11)}" y="24" width="6" height="3.2" rx="0.6" fill="#d9d5bd" stroke="#8d8a76" stroke-width="0.3"><title>On-board LED (GP25)</title></rect>
    <text x="${f(cx - 8)}" y="32" text-anchor="middle" class="small">LED</text>
    <rect x="${f(cx + 1)}" y="24" width="10" height="10" rx="1" fill="#e9e9e4" stroke="#9a9a93" stroke-width="0.5"><title>BOOTSEL button</title></rect>
    <circle cx="${f(cx + 6)}" cy="29" r="3" fill="#f7f7f4" stroke="#b9b9b2" stroke-width="0.5"/>
    <text x="${f(cx + 6)}" y="38.5" text-anchor="middle" class="small">BOOTSEL</text>
    <rect x="${f(cx - 8)}" y="50" width="16" height="11" rx="0.8" fill="#202020"/>
    <rect x="${f(cx - 13.25)}" y="${f(H / 2 - 13.25)}" width="26.5" height="26.5" rx="1" fill="#1b1b1b" stroke="#000" stroke-width="0.4"/>
    <circle cx="${f(cx - 10)}" cy="${f(H / 2 - 10)}" r="1" fill="#3a3a3a"/>
    <text x="${f(cx)}" y="${f(H / 2 + 1.5)}" text-anchor="middle" class="chip">RP2040</text>
    <rect x="${f(cx - 6)}" y="${f(H / 2 + 20)}" width="12" height="7" rx="1" fill="#b9bcc0"/>
    <text x="${f(cx)}" y="${f(H - 15)}" text-anchor="middle" class="name">Raspberry Pi Pico</text>
    ${holes}
    <g class="pin-names">${names}</g>`;
}

class PicoElement extends HTMLElement {
  get pinInfo() {
    return PIN_INFO;
  }

  get led() {
    return !!this._led;
  }

  set led(on) {
    this._led = !!on;
    const led = this.shadowRoot?.querySelector('.led');
    if (!led) return;
    led.setAttribute('fill', this._led ? '#4dff6a' : '#d9d5bd');
    led.setAttribute('filter', this._led ? 'url(#glow)' : '');
  }

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        :host { display: block; width: ${f(W)}px; height: ${f(H)}px; }
        svg { display: block; overflow: visible; }
        text { font-family: Arial, sans-serif; fill: #f2f2f2; }
        .pin-names text { font-size: 3.5px; }
        .small { font-size: 2.8px; }
        .chip { font-size: 4.4px; fill: #bdbdbd; letter-spacing: 0.2px; }
        .name { font-size: 4.2px; font-weight: bold; }
      </style>
      <svg width="${f(W)}" height="${f(H)}" viewBox="0 0 ${f(W)} ${f(H)}" xmlns="http://www.w3.org/2000/svg">
        <defs><filter id="glow" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="2" result="b"/>
          <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
        ${drawing()}
      </svg>`;
    this.led = this._led;
  }
}

if (!customElements.get('rel-pi-pico')) customElements.define('rel-pi-pico', PicoElement);
