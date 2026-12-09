// 74HC595: 8-bit serial-in shift register with an output latch (datasheet:
// Nexperia 74HC595, function table). Pins use the datasheet names.
//
// - SHCP rising edge: shift register <<= 1, bit 0 = DS (unless MR is low).
// - STCP rising edge: output latch = shift register.
// - MR low: clears the shift register (not the latch).
// - OE low: Q0..Q7 drive the latch bits; OE high: Q0..Q7 are high-impedance.
// - Q7S always shows shift register bit 7, for chaining into the next DS.
//
// Outputs change one CPU cycle after the clock edge (the real part's
// propagation delay is ~20 ns). This matters when chips share a clock: each
// chip must sample DS before the previous chip's Q7S moves.

const Q = ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7'];

export class ShiftRegister595 {
  static pins = ['DS', 'SHCP', 'STCP', 'OE', 'MR', ...Q, 'Q7S', 'VCC', 'GND'];

  constructor(ctx) {
    this.ctx = ctx;
    this.shift = 0;
    this.latch = 0;
  }

  attach() {
    const { ctx } = this;
    this.clockLevel = { SHCP: ctx.level('SHCP'), STCP: ctx.level('STCP') };
    ctx.watch('SHCP', (level) => this.clock('SHCP', level));
    ctx.watch('STCP', (level) => this.clock('STCP', level));
    ctx.watch('MR', (level) => {
      if (level === 'low') { this.shift = 0; this.later(() => this.driveSerial()); }
    });
    ctx.watch('OE', () => this.later(() => this.driveOutputs()));
    if (ctx.level('VCC') !== 'high' || ctx.level('GND') !== 'low') {
      ctx.warn(`${ctx.id}: VCC should go to 5V and GND to GND`);
    }
    this.driveSerial();
    this.driveOutputs();
  }

  later(fn) {
    this.ctx.after(1, fn);
  }

  clock(pin, level) {
    const rising = level === 'high' && this.clockLevel[pin] !== 'high';
    this.clockLevel[pin] = level;
    if (!rising) return;
    if (pin === 'SHCP') {
      if (this.ctx.level('MR') === 'low') return;
      const bit = this.ctx.level('DS') === 'high' ? 1 : 0;
      this.shift = ((this.shift << 1) | bit) & 0xff;
      this.later(() => this.driveSerial());
    } else {
      this.latch = this.shift;
      this.later(() => this.driveOutputs());
    }
  }

  driveSerial() {
    this.ctx.drive('Q7S', this.shift & 0x80 ? 'high' : 'low');
  }

  driveOutputs() {
    const enabled = this.ctx.level('OE') !== 'high';
    Q.forEach((pin, i) => this.ctx.drive(pin, enabled ? ((this.latch >> i) & 1 ? 'high' : 'low') : null));
  }

  state() {
    return { shift: this.shift, latch: this.latch };
  }
}
