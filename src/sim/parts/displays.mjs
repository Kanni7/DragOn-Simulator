// Display and input modules: SSD1306 OLED (I2C), TM1637 4-digit display,
// MAX7219 8x8 LED matrix chain, KY-040 rotary encoder.
// Behaviour from the chip datasheets (Solomon Systech SSD1306, Titan Micro
// TM1637, Maxim MAX7219) and the module pinouts in Wokwi's public part docs.

// ---------------------------------------------------------------- SSD1306

// Commands followed by parameter bytes (SSD1306 datasheet, command table).
const SSD1306_PARAMS = {
  0x20: 1, 0x21: 2, 0x22: 2, 0x26: 6, 0x27: 6, 0x29: 5, 0x2a: 5, 0xa3: 2,
  0x81: 1, 0x8d: 1, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1,
  0xad: 1,          // SH1106 DC-DC control / SSD1306 IREF select: one parameter either way
};

// 128x64 monochrome OLED on I2C (address 0x3C, or the i2cAddress attribute).
// RAM is 8 pages of 128 columns, one byte = 8 vertical pixels (LSB on top).
// Page/column pointer commands (B0-B7, 00-1F) are accepted in every
// addressing mode, so SH1106-style drivers (U8glib) also draw correctly.
export class Ssd1306 {
  static pins = ['GND', 'VCC', 'SCL', 'SDA'];

  constructor(ctx) {
    this.ctx = ctx;
    this.address = Number.parseInt(ctx.attrs.i2cAddress ?? '0x3c', 16) || 0x3c;
    this.ram = new Uint8Array(1024);
    this.reset();
    this.version = 0;
  }

  reset() {
    this.on = false;
    this.invert = false;
    this.allOn = false;
    this.mode = 2;                       // page addressing (power-on default)
    this.col = 0; this.page = 0;
    this.colStart = 0; this.colEnd = 127;
    this.pageStart = 0; this.pageEnd = 7;
    this.pageModeCol = 0;
    this.segRemap = false;
    this.comReverse = false;
    this.startLine = 0;
    this.pending = null;                 // command waiting for parameters
  }

  attach() {
    if (!this.ctx.onI2CBus('SDA', 'SCL')) {
      this.ctx.warn(`SSD1306 "${this.ctx.id}" SDA/SCL are not wired to the board's I2C pins.`);
      return;
    }
    this.ctx.i2c.add(this.address, this);
  }

  // ---- I2C: first byte of each transfer is a control byte (Co, D/C#).
  i2cConnect(write) {
    this.expectControl = true;
    return write;                        // reading is not supported over I2C
  }

  i2cWrite(byte) {
    if (this.expectControl) {
      this.continuation = (byte & 0x80) !== 0;
      this.isData = (byte & 0x40) !== 0;
      this.expectControl = false;
      return true;
    }
    if (this.isData) this.data(byte); else this.command(byte);
    if (this.continuation) this.expectControl = true;
    return true;
  }

  i2cRead() { return 0xff; }

  i2cStop() {}

  command(byte) {
    if (this.pending) {
      this.pending.args.push(byte);
      if (this.pending.args.length === this.pending.count) {
        const { cmd, args } = this.pending;
        this.pending = null;
        this.runCommand(cmd, args);
      }
      return;
    }
    const count = SSD1306_PARAMS[byte];
    if (count) this.pending = { cmd: byte, count, args: [] };
    else this.runCommand(byte, []);
  }

  runCommand(cmd, args) {
    const changed = () => { this.version++; };
    if (cmd <= 0x0f) { this.pageModeCol = (this.pageModeCol & 0xf0) | cmd; this.col = this.pageModeCol; return; }
    if (cmd <= 0x1f) { this.pageModeCol = (this.pageModeCol & 0x0f) | ((cmd & 0x0f) << 4); this.col = this.pageModeCol; return; }
    if (cmd >= 0x40 && cmd <= 0x7f) { this.startLine = cmd & 0x3f; changed(); return; }
    if (cmd >= 0xb0 && cmd <= 0xb7) { this.page = cmd & 7; return; }
    switch (cmd) {
      case 0x20: this.mode = args[0] & 3; break;
      case 0x21: this.colStart = args[0] & 0x7f; this.colEnd = args[1] & 0x7f; this.col = this.colStart; break;
      case 0x22: this.pageStart = args[0] & 7; this.pageEnd = args[1] & 7; this.page = this.pageStart; break;
      case 0xa0: case 0xa1: this.segRemap = cmd === 0xa1; changed(); break;
      case 0xa4: case 0xa5: this.allOn = cmd === 0xa5; changed(); break;
      case 0xa6: case 0xa7: this.invert = cmd === 0xa7; changed(); break;
      case 0xae: case 0xaf: this.on = cmd === 0xaf; changed(); break;
      case 0xc0: case 0xc8: this.comReverse = cmd === 0xc8; changed(); break;
      default: break;                    // timing, contrast, charge pump, scrolling: no visible effect here
    }
  }

  data(byte) {
    if (this.col < 128) {
      const i = this.page * 128 + this.col;
      if (this.ram[i] !== byte) { this.ram[i] = byte; this.version++; }
    }
    if (this.mode === 0) {               // horizontal
      if (++this.col > this.colEnd) {
        this.col = this.colStart;
        if (++this.page > this.pageEnd) this.page = this.pageStart;
      }
    } else if (this.mode === 1) {        // vertical
      if (++this.page > this.pageEnd) {
        this.page = this.pageStart;
        if (++this.col > this.colEnd) this.col = this.colStart;
      }
    } else if (++this.col > 127) {       // page mode: wrap within the page
      this.col = this.pageModeCol;
    }
  }

  // Pixel (x, y) as seen on the glass of a module in its usual orientation
  // (drivers send A1 + C8 for an upright picture).
  pixel(x, y) {
    if (!this.on) return 0;
    if (this.allOn) return 1;
    const col = this.segRemap ? x : 127 - x;
    const row = ((this.comReverse ? y : 63 - y) + this.startLine) & 63;
    const bit = (this.ram[(row >> 3) * 128 + col] >> (row & 7)) & 1;
    return bit ^ (this.invert ? 1 : 0);
  }

  // 128x64 bytes, 1 = lit.
  pixels() {
    if (this.cacheVersion !== this.version) {
      this.cache = new Uint8Array(128 * 64);
      for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) this.cache[y * 128 + x] = this.pixel(x, y);
      this.cacheVersion = this.version;
    }
    return this.cache;
  }

  // Text-art of the screen for tests: '#' lit, '.' dark.
  ascii(x0 = 0, y0 = 0, w = 128, h = 64) {
    const p = this.pixels();
    const rows = [];
    for (let y = y0; y < y0 + h; y++) {
      let line = '';
      for (let x = x0; x < x0 + w; x++) line += p[y * 128 + x] ? '#' : '.';
      rows.push(line);
    }
    return rows.join('\n');
  }

  state() {
    return { version: this.version, pixels: this.pixels() };
  }
}

// ---------------------------------------------------------------- TM1637

// TM1637 LED driver with a 4-digit display (colon on digit 2's bit 7).
// Two-wire protocol: start = DIO falls while CLK is high, stop = DIO rises
// while CLK is high, bits LSB first sampled on CLK rising, and the chip pulls
// DIO low for the 9th clock as an acknowledge. The module pulls both lines up.
export class Tm1637 {
  static pins = ['CLK', 'DIO', 'VCC', 'GND'];

  constructor(ctx) {
    this.ctx = ctx;
    this.digits = [0, 0, 0, 0, 0, 0];
    this.on = false;
    this.brightness = 0;
    this.version = 0;
    this.active = false;
  }

  attach() {
    this.ctx.drive('CLK', 'pullup');
    this.ctx.drive('DIO', 'pullup');
    this.clk = this.ctx.level('CLK');
    this.dio = this.ctx.level('DIO');
    this.ctx.watch('CLK', (level) => this.onClk(level));
    this.ctx.watch('DIO', (level) => this.onDio(level));
  }

  onDio(level) {
    const prev = this.dio;
    this.dio = level;
    if (this.acking || this.clk !== 'high') return;
    if (prev === 'high' && level === 'low') {          // start
      this.active = true;
      this.bits = 0; this.byte = 0; this.index = 0;
    } else if (prev === 'low' && level === 'high') {   // stop
      this.active = false;
    }
  }

  onClk(level) {
    const prev = this.clk;
    this.clk = level;
    if (!this.active) return;
    if (prev !== 'high' && level === 'high') {
      if (this.bits < 8) {
        if (this.dio === 'high') this.byte |= 1 << this.bits;
        this.bits++;
      }
    } else if (prev === 'high' && level === 'low') {
      if (this.acking) {                                // end of the 9th clock
        this.acking = false;
        this.ctx.drive('DIO', 'pullup');
        this.bits = 0; this.byte = 0;
      } else if (this.bits === 8) {                     // after the 8th clock: acknowledge
        this.receive(this.byte, this.index++);
        this.acking = true;
        this.ctx.drive('DIO', 'low');
      }
    }
  }

  receive(byte, index) {
    if (index === 0) {
      const kind = byte & 0xc0;
      this.command = kind;
      if (kind === 0x40) this.autoIncrement = (byte & 0x04) === 0;
      else if (kind === 0xc0) this.address = byte & 0x07;
      else if (kind === 0x80) {
        this.on = (byte & 0x08) !== 0;
        this.brightness = byte & 0x07;
        this.version++;
      }
      return;
    }
    if (this.command === 0xc0 && this.address < 6) {
      if (this.digits[this.address] !== byte) { this.digits[this.address] = byte; this.version++; }
      if (this.autoIncrement !== false) this.address++;
    }
  }

  // Segment bytes of the 4 visible digits (bit 0 = A ... bit 6 = G, bit 7 = DP/colon).
  segments() {
    return this.on ? this.digits.slice(0, 4) : [0, 0, 0, 0];
  }

  text() {
    const glyphs = { 0x3f: '0', 0x06: '1', 0x5b: '2', 0x4f: '3', 0x66: '4', 0x6d: '5', 0x7d: '6', 0x07: '7', 0x7f: '8', 0x6f: '9', 0x00: ' ', 0x40: '-' };
    return this.segments().map((b) => glyphs[b & 0x7f] ?? '?').join('');
  }

  state() {
    return { version: this.version, segments: this.segments(), colon: this.on && (this.digits[1] & 0x80) !== 0 };
  }
}

// ---------------------------------------------------------------- MAX7219

// A chain of MAX7219 8x8 LED matrix units on one module ("chain" attribute).
// Each unit has a 16-bit shift register: DIN is sampled on CLK rising (D15
// first), the last unit's D15 is put on DOUT at CLK falling, and
// CS rising latches every unit's register (address in D11-D8, data D7-D0).
// Layout "fc16": unit 0 (nearest DIN, on the right) is the rightmost 8x8
// block, digit register n is pixel row n-1, data bit 7 is the left column.
export class Max7219Matrix {
  static pins = ['V+', 'GND', 'DIN', 'CS', 'CLK', 'V+.2', 'GND.2', 'DOUT', 'CS.2', 'CLK.2'];
  static wires = [['V+', 'V+.2'], ['GND', 'GND.2'], ['CS', 'CS.2'], ['CLK', 'CLK.2']];

  constructor(ctx) {
    this.ctx = ctx;
    this.chain = Math.max(1, Math.min(16, Number.parseInt(ctx.attrs.chain ?? '1', 10) || 1));
    this.layout = ctx.attrs.layout ?? 'parola';
    this.shift = new Uint16Array(this.chain);
    this.rows = Array.from({ length: this.chain }, () => new Uint8Array(8));
    this.shutdown = new Array(this.chain).fill(true);
    this.test = new Array(this.chain).fill(false);
    this.scanLimit = new Array(this.chain).fill(7);
    this.version = 0;
  }

  attach() {
    if (this.layout !== 'fc16') this.ctx.warn(`MAX7219 "${this.ctx.id}": only the "fc16" layout is modelled; "${this.layout}" is drawn like fc16.`);
    this.clk = this.ctx.level('CLK');
    this.cs = this.ctx.level('CS');
    this.ctx.drive('DOUT', 'low');
    this.ctx.watch('CLK', (level) => {
      const prev = this.clk;
      this.clk = level;
      if (prev !== 'high' && level === 'high') this.clockIn(this.ctx.level('DIN') === 'high' ? 1 : 0);
      // DOUT shows the last unit's D15: the bit the next chip samples on the next rising edge.
      else if (prev === 'high' && level === 'low') this.ctx.drive('DOUT', (this.shift[this.chain - 1] >> 15) & 1 ? 'high' : 'low');
    });
    this.ctx.watch('CS', (level) => {
      const prev = this.cs;
      this.cs = level;
      if (prev !== 'high' && level === 'high') this.load();
    });
  }

  clockIn(bit) {
    let carry = bit;
    for (let i = 0; i < this.chain; i++) {
      const outBit = (this.shift[i] >> 15) & 1;
      this.shift[i] = ((this.shift[i] << 1) | carry) & 0xffff;
      carry = outBit;
    }
  }

  load() {
    for (let i = 0; i < this.chain; i++) {
      const addr = (this.shift[i] >> 8) & 0x0f;
      const data = this.shift[i] & 0xff;
      if (addr >= 1 && addr <= 8) {
        if (this.rows[i][addr - 1] !== data) { this.rows[i][addr - 1] = data; this.version++; }
      } else if (addr === 0x0b) { this.scanLimit[i] = data & 7; this.version++; }
      else if (addr === 0x0c) { this.shutdown[i] = (data & 1) === 0; this.version++; }
      else if (addr === 0x0f) { this.test[i] = (data & 1) === 1; this.version++; }
      // 0x09 decode mode and 0x0A intensity have no visible effect in matrix use.
    }
  }

  // Pixels of the whole module, (8 * chain) x 8, row-major, 1 = lit.
  pixels() {
    if (this.cacheVersion !== this.version) {
      const w = 8 * this.chain;
      const p = new Uint8Array(w * 8);
      for (let unit = 0; unit < this.chain; unit++) {
        const block = this.chain - 1 - unit;
        for (let row = 0; row < 8; row++) {
          const bits = this.test[unit] ? 0xff : this.shutdown[unit] || row > this.scanLimit[unit] ? 0 : this.rows[unit][row];
          for (let c = 0; c < 8; c++) p[row * w + block * 8 + c] = (bits >> (7 - c)) & 1;
        }
      }
      this.cache = p;
      this.cacheVersion = this.version;
    }
    return this.cache;
  }

  state() {
    return { version: this.version, pixels: this.pixels() };
  }
}

// ---------------------------------------------------------------- KY-040

// Rotary encoder module: CLK and DT are pulled up on the module; one detent
// pulses both low, CLK first when turning clockwise, DT first when turning
// counterclockwise. SW connects to GND while the knob is pressed.
export class Ky040 {
  static pins = ['CLK', 'DT', 'SW', 'VCC', 'GND'];

  constructor(ctx) {
    this.ctx = ctx;
    this.pressed = false;
    this.angle = 0;
  }

  declare() {
    this.sw = this.ctx.addSwitch('SW', 'GND');
  }

  attach() {
    this.ctx.drive('CLK', 'pullup');
    this.ctx.drive('DT', 'pullup');
  }

  input(event) {
    if (event.type === 'press' || event.type === 'release') {
      this.pressed = event.type === 'press';
      this.ctx.setSwitch(this.sw, this.pressed);
    } else if (event.type === 'rotate') {
      const [first, second] = event.direction === 'ccw' ? ['DT', 'CLK'] : ['CLK', 'DT'];
      const ms = this.ctx.clockHz / 1000;
      this.angle += event.direction === 'ccw' ? -18 : 18;
      this.ctx.drive(first, 'low');
      this.ctx.after(ms, () => this.ctx.drive(second, 'low'));
      this.ctx.after(2 * ms, () => this.ctx.drive(first, 'pullup'));
      this.ctx.after(3 * ms, () => this.ctx.drive(second, 'pullup'));
    }
  }

  state() {
    return { pressed: this.pressed, angle: this.angle };
  }
}
