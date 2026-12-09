// HD44780-compatible character LCD (16x2 or 20x4), in parallel mode as driven
// by the Arduino LiquidCrystal library (data latched on the falling edge of E),
// or behind a PCF8574 I2C backpack ("pins": "i2c") as driven by LiquidCrystal_I2C.
// Behaviour follows the Hitachi HD44780U datasheet instruction table.

const PARALLEL_PINS = ['VSS', 'VDD', 'V0', 'RS', 'RW', 'E', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A', 'K'];
const I2C_PINS = ['GND', 'VCC', 'SDA', 'SCL'];

// PCF8574 backpack wiring (the common LCM1602 module): P0 RS, P1 RW, P2 E,
// P3 backlight, P4-P7 D4-D7.
const BP_RS = 0x01;
const BP_RW = 0x02;
const BP_E = 0x04;
const BP_LIGHT = 0x08;

export class Lcd1602 {
  static pins = (attrs) => (attrs?.pins === 'i2c' ? I2C_PINS : PARALLEL_PINS);

  constructor(ctx, size = { cols: 16, rows: 2 }) {
    this.ctx = ctx;
    this.cols = size.cols;
    this.rows = size.rows;
    const attrs = ctx.attrs ?? {};
    this.i2cMode = attrs.pins === 'i2c';
    this.address = Number.parseInt(attrs.i2cAddress ?? '0x27', 16) || 0x27;
    this.backlight = true;
    this.port = 0;
    this.ddram = new Uint8Array(0x80).fill(0x20);
    this.cgram = new Uint8Array(64);
    this.eightBit = true;       // power-on state
    this.twoLine = false;
    this.pendingHigh = null;    // first nibble in 4-bit mode
    this.ac = 0;                // address counter
    this.useCgram = false;
    this.increment = true;
    this.shiftOnWrite = false;
    this.displayOn = false;
    this.cursorOn = false;
    this.blinkOn = false;
    this.shift = 0;
    this.lastE = 'low';
    this.writes = 0;
  }

  attach() {
    if (this.i2cMode) {
      if (!this.ctx.onI2CBus('SDA', 'SCL')) {
        this.ctx.warn(`LCD "${this.ctx.id}" SDA/SCL are not wired to the board's I2C pins.`);
        return;
      }
      this.ctx.i2c.add(this.address, this);
      return;
    }
    this.ctx.watch('E', (level) => {
      if (this.lastE === 'high' && level !== 'high') this.latchPins();
      this.lastE = level;
    });
    this.lastE = this.ctx.level('E');
  }

  bit(pin) {
    return this.ctx.level(pin) === 'high' ? 1 : 0;
  }

  latchPins() {
    if (this.ctx.level('RW') === 'high') return; // reads (busy flag) are not modelled
    const high = (this.bit('D7') << 3) | (this.bit('D6') << 2) | (this.bit('D5') << 1) | this.bit('D4');
    const low = (this.bit('D3') << 3) | (this.bit('D2') << 2) | (this.bit('D1') << 1) | this.bit('D0');
    this.latch(this.bit('RS'), high, low);
  }

  // ---- PCF8574 backpack: each byte written sets the 8 port pins; the LCD
  // latches D4-D7 when E falls.
  i2cConnect() { return true; }

  i2cWrite(byte) {
    const fell = (this.port & BP_E) && !(byte & BP_E);
    this.port = byte;
    this.backlight = !!(byte & BP_LIGHT);
    if (fell && !(byte & BP_RW)) this.latch(byte & BP_RS ? 1 : 0, byte >> 4, 0);
    return true;
  }

  i2cRead() { return this.port; }

  i2cStop() {}

  latch(rs, high, low) {
    if (this.eightBit) {
      this.execute(rs, (high << 4) | low);
    } else if (this.pendingHigh === null) {
      this.pendingHigh = high;
    } else {
      const value = (this.pendingHigh << 4) | high;
      this.pendingHigh = null;
      this.execute(rs, value);
    }
  }

  execute(rs, value) {
    this.writes++;
    if (rs) return this.writeData(value);
    if (value & 0x80) { this.useCgram = false; this.ac = value & 0x7f; return; }
    if (value & 0x40) { this.useCgram = true; this.ac = value & 0x3f; return; }
    if (value & 0x20) {
      this.eightBit = !!(value & 0x10);
      this.twoLine = !!(value & 0x08);
      this.pendingHigh = null;
      return;
    }
    if (value & 0x10) {
      const right = !!(value & 0x04);
      if (value & 0x08) this.shift = (this.shift + (right ? -1 : 1) + 40) % 40;
      else this.moveCursor(right);
      return;
    }
    if (value & 0x08) {
      this.displayOn = !!(value & 0x04);
      this.cursorOn = !!(value & 0x02);
      this.blinkOn = !!(value & 0x01);
      return;
    }
    if (value & 0x04) {
      this.increment = !!(value & 0x02);
      this.shiftOnWrite = !!(value & 0x01);
      return;
    }
    if (value & 0x02) { this.ac = 0; this.shift = 0; this.useCgram = false; return; }
    if (value & 0x01) {
      this.ddram.fill(0x20);
      this.ac = 0;
      this.shift = 0;
      this.increment = true;
      this.useCgram = false;
    }
  }

  moveCursor(right) {
    if (this.useCgram) {
      this.ac = (this.ac + (right ? 1 : -1)) & 0x3f;
      return;
    }
    if (!this.twoLine) {
      this.ac = (this.ac + (right ? 1 : -1) + 80) % 80;
      return;
    }
    // Two-line mode: 0x00-0x27 and 0x40-0x67, wrapping from one line to the other.
    let a = this.ac;
    if (right) a = a === 0x27 ? 0x40 : a === 0x67 ? 0x00 : a + 1;
    else a = a === 0x00 ? 0x67 : a === 0x40 ? 0x27 : a - 1;
    this.ac = a;
  }

  writeData(value) {
    if (this.useCgram) {
      this.cgram[this.ac] = value & 0x1f;
    } else {
      this.ddram[this.ac & 0x7f] = value;
      if (this.shiftOnWrite) this.shift = (this.shift + (this.increment ? 1 : -1) + 40) % 40;
    }
    this.moveCursor(this.increment);
  }

  // Text currently on screen, row by row (for tests and the UI).
  // Rows 3 and 4 of a 20x4 display continue lines 1 and 2 (DDRAM 0x14, 0x54).
  characters() {
    const out = new Uint8Array(this.cols * this.rows);
    if (!this.displayOn) return out.fill(0x20);
    for (let r = 0; r < this.rows; r++) {
      const base = r % 2 === 0 ? 0x00 : 0x40;
      const offset = r >= 2 ? this.cols : 0;
      for (let c = 0; c < this.cols; c++) {
        out[r * this.cols + c] = this.ddram[base + ((offset + c + this.shift) % 40)];
      }
    }
    return out;
  }

  text() {
    const chars = this.characters();
    const rows = [];
    for (let r = 0; r < this.rows; r++) {
      rows.push(String.fromCharCode(...chars.slice(r * this.cols, (r + 1) * this.cols)).replace(/[\x00-\x07]/g, (c) => `{${c.charCodeAt(0)}}`));
    }
    return rows;
  }

  state() {
    let line = this.ac >= 0x40 ? 1 : 0;
    let col = ((this.ac & 0x3f) - this.shift + 40) % 40;
    if (this.rows > 2 && col >= this.cols && col < this.cols * 2) { line += 2; col -= this.cols; }
    return {
      backlight: !this.i2cMode || this.backlight,
      characters: this.characters(),
      cgram: this.cgram,
      cursor: this.displayOn && this.cursorOn && !this.useCgram,
      blink: this.displayOn && this.blinkOn && !this.useCgram,
      cursorX: col,
      cursorY: line,
    };
  }
}

export class Lcd2004 extends Lcd1602 {
  static pins = Lcd1602.pins;

  constructor(ctx) {
    super(ctx, { cols: 20, rows: 4 });
  }
}
