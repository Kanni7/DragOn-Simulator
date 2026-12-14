// Output parts for free-form circuits: RGB LED, 10-segment LED bar graph and
// WS2812 ("NeoPixel") LEDs, rings and matrices.

import { forwardVolts, ledAmps, ledBrightness, LED_MIN_AMPS, RGB_FORWARD_VOLTS } from '../led.mjs';

// ---------------------------------------------------------------- RGB LED

// Common cathode (default) or common anode ("common": "anode") RGB LED.
// Each colour is lit while enough current flows between its pin and COM (led.mjs),
// so a large resistor dims it or keeps it dark; brightness is that times the lit
// time over the frame, so analogWrite() PWM dims it too.
export class RgbLed {
  static pins = ['R', 'COM', 'G', 'B'];

  constructor(ctx) {
    this.ctx = ctx;
    this.anode = String(ctx.attrs.common ?? 'cathode') === 'anode';
    this.amps = { R: 0, G: 0, B: 0 };      // each colour's current while lit
  }

  attach() {
    this.lights = { R: this.ctx.tracker(), G: this.ctx.tracker(), B: this.ctx.tracker() };
    for (const pin of ['R', 'G', 'B', 'COM']) this.ctx.watch(pin, () => this.update());
    this.update();
  }

  update() {
    for (const pin of ['R', 'G', 'B']) {
      const amps = this.anode ? ledAmps(this.ctx, 'COM', pin, RGB_FORWARD_VOLTS[pin]) : ledAmps(this.ctx, pin, 'COM', RGB_FORWARD_VOLTS[pin]);
      const on = amps >= LED_MIN_AMPS;
      if (on) this.amps[pin] = amps;
      this.lights[pin].set(on);
    }
  }

  state(windowCycles) {
    this.update();      // a voltage can change without a logic level changing
    const v = (pin) => Math.min(1, this.lights[pin].duty(windowCycles) * 1.1) * ledBrightness(this.amps[pin]);
    return { r: v('R'), g: v('G'), b: v('B') };
  }
}

// ---------------------------------------------------------------- LED bar graph

// 10 LEDs: segment n lights while enough current flows from An to Cn (led.mjs).
export class LedBarGraph {
  static pins = [
    'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10',
    'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10',
  ];

  constructor(ctx) {
    this.ctx = ctx;
    this.vf = forwardVolts(ctx.attrs.color);
  }

  attach() {
    this.lights = Array.from({ length: 10 }, () => this.ctx.tracker());
    for (let i = 1; i <= 10; i++) {
      this.ctx.watch(`A${i}`, () => this.update(i));
      this.ctx.watch(`C${i}`, () => this.update(i));
      this.update(i);
    }
  }

  update(i) {
    this.lights[i - 1].set(ledAmps(this.ctx, `A${i}`, `C${i}`, this.vf) >= LED_MIN_AMPS);
  }

  state(windowCycles) {
    for (let i = 1; i <= 10; i++) this.update(i);
    return { values: this.lights.map((l) => (l.duty(windowCycles) > 0.05 ? 1 : 0)) };
  }
}

// ---------------------------------------------------------------- WS2812

// WS2812B data decoding: each bit is a high pulse, ~0.4 us for 0 and ~0.8 us
// for 1 (threshold 0.6 us); 24 bits per LED in G, R, B order, MSB first; a low
// gap over 50 us resets to the first LED. Once a part has all its LEDs, later
// bits pass through to DOUT, so chained strips work. (WS2812B datasheet.)
class Ws2812Chain {
  constructor(ctx, count, { vcc, gnd }) {
    this.ctx = ctx;
    this.count = count;
    this.vcc = vcc;
    this.gnd = gnd;
    this.pixels = new Uint8Array(count * 3);   // r, g, b per LED
    this.version = 0;
    this.index = 0;
    this.bits = 0;
    this.value = 0;
    this.riseAt = null;
    this.fallAt = null;
    this.forwarding = false;
  }

  attach() {
    const usToCycles = this.ctx.clockHz / 1e6;
    this.bitThreshold = 0.6 * usToCycles;
    this.resetCycles = 50 * usToCycles;
    this.ctx.watch('DIN', (level) => {
      const now = this.ctx.cycles();
      if (level === 'high') {
        if (this.fallAt !== null && now - this.fallAt > this.resetCycles) this.reset();
        this.riseAt = now;
        if (this.forwarding) this.ctx.drive('DOUT', 'high');
        return;
      }
      if (level !== 'low' || this.riseAt === null) return;
      this.fallAt = now;
      if (this.forwarding) { this.ctx.drive('DOUT', 'low'); return; }
      this.bit(now - this.riseAt > this.bitThreshold ? 1 : 0);
    });
  }

  reset() {
    this.index = 0;
    this.bits = 0;
    this.value = 0;
    if (this.forwarding) this.ctx.drive('DOUT', 'low');
    this.forwarding = false;
  }

  bit(b) {
    this.value = (this.value << 1) | b;
    if (++this.bits < 24) return;
    const g = (this.value >> 16) & 0xff;
    const r = (this.value >> 8) & 0xff;
    const bl = this.value & 0xff;
    const at = this.index * 3;
    if (this.pixels[at] !== r || this.pixels[at + 1] !== g || this.pixels[at + 2] !== bl) {
      this.pixels[at] = r; this.pixels[at + 1] = g; this.pixels[at + 2] = bl;
      this.version++;
    }
    this.bits = 0;
    this.value = 0;
    if (++this.index >= this.count) this.forwarding = true;
  }

  powered() {
    const vcc = this.ctx.voltage(this.vcc);
    const gnd = this.ctx.voltage(this.gnd);
    return vcc !== null && gnd !== null && vcc - gnd >= 3;
  }

  state() {
    return { pixels: this.pixels, version: this.version, powered: this.powered() };
  }
}

// Single 5050 NeoPixel (wokwi-neopixel).
export class NeoPixel extends Ws2812Chain {
  static pins = ['VDD', 'DOUT', 'VSS', 'DIN'];

  constructor(ctx) {
    super(ctx, 1, { vcc: 'VDD', gnd: 'VSS' });
  }
}

// NeoPixel ring ("pixels" attribute, default 16).
export class NeoPixelRing extends Ws2812Chain {
  static pins = ['GND', 'VCC', 'DIN', 'DOUT'];

  constructor(ctx) {
    super(ctx, Math.max(1, Math.min(256, Math.floor(Number(ctx.attrs.pixels) || 16))), { vcc: 'VCC', gnd: 'GND' });
  }
}

// NeoPixel matrix ("rows" x "cols", default 8 x 8), row by row from the top left.
export class NeoPixelMatrix extends Ws2812Chain {
  static pins = ['GND', 'VCC', 'DIN', 'DOUT'];

  constructor(ctx) {
    const rows = Math.max(1, Math.min(32, Math.floor(Number(ctx.attrs.rows) || 8)));
    const cols = Math.max(1, Math.min(32, Math.floor(Number(ctx.attrs.cols) || 8)));
    super(ctx, rows * cols, { vcc: 'VCC', gnd: 'GND' });
    this.rows = rows;
    this.cols = cols;
  }
}
