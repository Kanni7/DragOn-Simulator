// A 74HC595 in a DIP-16 package, drawn from the datasheet pinout.
// Notch on the left; pins 1-8 along the bottom (left to right), 9-16 along
// the top (right to left). Exposes `pinInfo` like the @wokwi/elements parts.

const PITCH = 9.6;              // 0.1 inch at 96 px per inch
const WIDTH = PITCH * 8;
const HEIGHT = 40;
const NAMES = {
  1: 'Q1', 2: 'Q2', 3: 'Q3', 4: 'Q4', 5: 'Q5', 6: 'Q6', 7: 'Q7', 8: 'GND',
  9: 'Q7S', 10: 'MR', 11: 'SHCP', 12: 'STCP', 13: 'OE', 14: 'DS', 15: 'Q0', 16: 'VCC',
};

function pinPosition(number) {
  if (number <= 8) return { x: PITCH / 2 + (number - 1) * PITCH, y: HEIGHT - 1 };
  return { x: PITCH / 2 + (16 - number) * PITCH, y: 1 };
}

const PIN_INFO = Object.entries(NAMES).map(([number, name]) => ({ name, number: Number(number), ...pinPosition(Number(number)), signals: [] }));

class HC595Element extends HTMLElement {
  get pinInfo() {
    return PIN_INFO;
  }

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: 'open' });
    const pins = PIN_INFO.map(({ name, number, x, y }) => {
      const top = y < HEIGHT / 2;
      return `<rect x="${x - 1.6}" y="${top ? 0 : HEIGHT - 6}" width="3.2" height="6" rx="0.6" fill="#c9c9c9"><title>${name} (pin ${number})</title></rect>`;
    }).join('');
    root.innerHTML = `
      <style>:host { display: block; width: ${WIDTH}px; height: ${HEIGHT}px; } svg { display: block; }</style>
      <svg width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" xmlns="http://www.w3.org/2000/svg">
        ${pins}
        <rect x="0" y="5" width="${WIDTH}" height="${HEIGHT - 10}" rx="1.5" fill="#262626" stroke="#111" stroke-width="0.6"/>
        <path d="M0 15 a5 5 0 0 1 0 10 Z" fill="#111"/>
        <circle cx="${PITCH / 2}" cy="${HEIGHT - 10}" r="1.4" fill="#4a4a4a"/>
        <text x="${WIDTH / 2 + 3}" y="${HEIGHT / 2 + 3.2}" text-anchor="middle" fill="#cfcfcf"
          font-family="Arial, sans-serif" font-size="8.5" letter-spacing="0.4">74HC595</text>
      </svg>`;
  }
}

if (!customElements.get('rel-74hc595')) customElements.define('rel-74hc595', HC595Element);
