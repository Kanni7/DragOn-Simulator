// LEDs, push buttons, buzzers, servos, keypads and the board's own LEDs.

import { forwardVolts, ledAmps, ledBrightness, LED_MIN_AMPS } from '../led.mjs';

const isDriven = (level) => level === 'high' || level === 'low';

// Lit while enough current flows from A to C (led.mjs): through a large resistor, or
// from a pin left as INPUT_PULLUP, it is dim or stays dark, as on a real board.
// Brightness is that current's brightness times the lit time, so PWM dims it too.
export class Led {
  static pins = ['A', 'C'];

  constructor(ctx) {
    this.ctx = ctx;
    this.vf = forwardVolts(ctx.attrs.color);
    this.amps = 0;            // the current while lit
  }

  attach() {
    this.light = this.ctx.tracker();
    this.ctx.watch('A', () => this.update());
    this.ctx.watch('C', () => this.update());
    this.update();
  }

  update() {
    const amps = ledAmps(this.ctx, 'A', 'C', this.vf);
    const on = amps >= LED_MIN_AMPS;
    if (on) this.amps = amps;
    if (on !== this.light.on) {
      this.light.set(on);
      this.ctx.emit('led', on);
    }
  }

  state(windowCycles) {
    // A voltage can change without a logic level changing (a potentiometer's wiper).
    this.update();
    const duty = this.light.duty(windowCycles);
    return { on: duty > 0.01, brightness: Math.min(1, duty * 1.2) * ledBrightness(this.amps) };
  }
}

// 12 mm push button: 1.l/1.r are one terminal, 2.l/2.r the other.
export class PushButton {
  static pins = ['1.l', '1.r', '2.l', '2.r'];
  static wires = [['1.l', '1.r'], ['2.l', '2.r']];

  constructor(ctx) {
    this.ctx = ctx;
    this.pressed = false;
  }

  declare() {
    this.sw = this.ctx.addSwitch('1.l', '2.l');
  }

  input(event) {
    if (event.type !== 'press' && event.type !== 'release') return;
    this.pressed = event.type === 'press';
    this.ctx.setSwitch(this.sw, this.pressed);
  }

  state() {
    return { pressed: this.pressed };
  }
}

// Piezo buzzer: reports the frequency of the square wave across its pins.
export class Buzzer {
  static pins = ['1', '2'];

  constructor(ctx) {
    this.ctx = ctx;
    this.active = false;
    this.lastRise = -Infinity;
    this.period = 0;
    this.tones = [];        // [{ timeMs, frequency }] each time the pitch changes
  }

  attach() {
    this.ctx.watch('1', () => this.update());
    this.ctx.watch('2', () => this.update());
  }

  update() {
    const a = this.ctx.level('1');
    const b = this.ctx.level('2');
    const active = isDriven(a) && isDriven(b) && a !== b;
    if (active === this.active) return;
    this.active = active;
    if (!active) return;
    const wasSilent = this.frequency() === 0;
    const now = this.ctx.cycles();
    const period = now - this.lastRise;
    this.lastRise = now;
    const hz = this.ctx.clockHz / period;
    if (!(hz >= 20 && hz <= 20_000)) {
      this.candidate = 0;
      this.resumed = true;
      return;
    }
    if (wasSilent) this.resumed = true;
    // A pitch counts once two consecutive periods agree (so the one odd period
    // produced when tone() switches frequency is skipped). A new note is
    // recorded when it differs from the note's starting pitch by more than 3%
    // (half a semitone is ~2.9%); interrupt latency jitters single periods by
    // up to ~1%, which must not count as a new note.
    const same = (a, b) => Math.abs(a - b) <= b * 0.03;
    if (this.candidate && same(period, this.candidate)) {
      const pair = (period + this.candidate) / 2;
      if (this.resumed || !this.reference || !same(pair, this.reference)) {
        this.reference = pair;
        this.tones.push({ timeMs: this.ctx.timeMs(), frequency: Math.round(this.ctx.clockHz / pair) });
      }
      this.period = pair;
      this.resumed = false;
    }
    this.candidate = period;
  }

  frequency() {
    if (!this.period) return 0;
    const silentAfter = Math.max(this.period * 2.5, this.ctx.clockHz * 0.03);
    return this.ctx.cycles() - this.lastRise > silentAfter ? 0 : this.ctx.clockHz / this.period;
  }

  state() {
    const frequency = this.frequency();
    return { playing: frequency > 0, frequency };
  }
}

// Hobby servo: angle follows the width of the pulses on PWM, using the
// Arduino Servo library's 544-2400 us range for 0-180 degrees.
export class Servo {
  static pins = ['GND', 'V+', 'PWM'];

  constructor(ctx) {
    this.ctx = ctx;
    this.angle = Number(ctx.attrs.angle ?? 0) || 0;
    this.riseAt = null;
    this.pulses = 0;
  }

  attach() {
    this.ctx.watch('PWM', (level) => {
      const now = this.ctx.cycles();
      if (level === 'high') {
        this.riseAt = now;
      } else if (this.riseAt !== null) {
        const us = ((now - this.riseAt) / this.ctx.clockHz) * 1e6;
        this.riseAt = null;
        if (us >= 400 && us <= 2800) {
          const angle = ((us - 544) / (2400 - 544)) * 180;
          this.angle = Math.round(Math.max(0, Math.min(180, angle)) * 10) / 10;
          this.pulses++;
        }
      }
    });
  }

  state() {
    return { angle: this.angle };
  }
}

// 4x4 membrane keypad: pressing a key connects its row line to its column line.
const DEFAULT_KEYS = ['123A', '456B', '789C', '*0#D'];

export class Keypad {
  static pins = ['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'];

  constructor(ctx) {
    this.ctx = ctx;
    this.pressed = new Set();
    this.switches = new Map();
  }

  declare() {
    DEFAULT_KEYS.forEach((row, r) => {
      [...row].forEach((key, c) => {
        this.switches.set(key, this.ctx.addSwitch(`R${r + 1}`, `C${c + 1}`));
      });
    });
  }

  input(event) {
    const sw = this.switches.get(String(event.key));
    if (sw === undefined) return;
    if (event.type === 'press') this.pressed.add(event.key);
    else if (event.type === 'release') this.pressed.delete(event.key);
    else return;
    this.ctx.setSwitch(sw, event.type === 'press');
  }

  state() {
    return { pressed: [...this.pressed] };
  }
}

// Arduino board: the "L" LED on pin 13 and the power LED.
export class Board {
  constructor(ctx) {
    this.ctx = ctx;
  }

  attach() {
    const pin = this.ctx.board.builtinLedPin;
    this.light = this.ctx.tracker();
    this.ctx.watch(pin, (level) => this.light.set(level === 'high'));
    this.light.set(this.ctx.level(pin) === 'high');
  }

  state(windowCycles) {
    return { led13: this.light.duty(windowCycles) > 0.01, ledPower: true };
  }
}
