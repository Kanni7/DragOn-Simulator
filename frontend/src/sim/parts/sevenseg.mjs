// 7-segment display (1, 2, 3 or 4 digits, common anode or cathode).
// Segment s of digit d lights when current can flow from the digit's common
// pin through the segment: anode high + segment low (common anode), or the
// reverse for common cathode. Multiplexing is handled by measuring how long
// each segment is lit, as the eye would.

const SEGMENTS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'DP'];

function commonPins(digits) {
  if (digits === 1) return [['COM.1', 'COM.2']];
  return Array.from({ length: digits }, (_, i) => [`DIG${i + 1}`]);
}

export class SevenSegment {
  static pinsFor(attrs) {
    const digits = Number(attrs?.digits ?? 1);
    const pins = [...SEGMENTS, ...commonPins(digits).flat()];
    if (digits === 4) pins.push('COM', 'CLN');
    return pins;
  }

  constructor(ctx) {
    this.ctx = ctx;
    this.digits = Number(ctx.attrs.digits ?? 1);
    this.anode = (ctx.attrs.common ?? 'anode') !== 'cathode';
    this.commons = commonPins(this.digits);
  }

  attach() {
    this.lights = Array.from({ length: this.digits * 8 }, () => this.ctx.tracker());
    this.colon = this.digits === 4 ? this.ctx.tracker() : null;
    for (const pin of SevenSegment.pinsFor({ digits: this.digits })) this.ctx.watch(pin, () => this.update());
    this.update();
  }

  // 'on' side of the common pin, and of the segment pin.
  conducts(commonLevel, segmentLevel) {
    return this.anode
      ? commonLevel === 'high' && segmentLevel === 'low'
      : commonLevel === 'low' && segmentLevel === 'high';
  }

  update() {
    const seg = SEGMENTS.map((s) => this.ctx.level(s));
    for (let d = 0; d < this.digits; d++) {
      const com = this.commons[d].some((p) => this.ctx.level(p) === (this.anode ? 'high' : 'low'))
        ? (this.anode ? 'high' : 'low') : 'floating';
      for (let s = 0; s < 8; s++) this.lights[d * 8 + s].set(this.conducts(com, seg[s]));
    }
    if (this.colon) this.colon.set(this.conducts(this.ctx.level('COM'), this.ctx.level('CLN')));
  }

  state(windowCycles) {
    const duties = this.lights.map((t) => t.duty(windowCycles));
    const max = Math.max(...duties);
    const values = duties.map((d) => (d > 0.002 && d >= max * 0.25 ? 1 : 0));
    const colonDuty = this.colon ? this.colon.duty(windowCycles) : 0;
    return { values, colon: this.digits === 4, colonValue: colonDuty > 0.01 };
  }

  // Decode lit segments into characters, for tests.
  read(windowCycles) {
    const { values, colonValue } = this.state(windowCycles);
    const glyphs = {
      '0111111': '0', '0000110': '1', '1011011': '2', '1001111': '3', '1100110': '4',
      '1101101': '5', '1111101': '6', '0000111': '7', '1111111': '8', '1101111': '9',
      '0000000': ' ', '1011100': 'o', '1010100': 'n', '1110001': 'F', '1000000': '-', '1100011': '°',
    };
    let text = '';
    for (let d = 0; d < this.digits; d++) {
      const bits = values.slice(d * 8, d * 8 + 7).reverse().join('');
      text += glyphs[bits] ?? '?';
    }
    return { text, colon: colonValue, values };
  }
}
