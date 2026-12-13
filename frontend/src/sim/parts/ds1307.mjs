// DS1307 real-time clock on I2C address 0x68 (Maxim DS1307 datasheet).
// Registers 0x00-0x06 hold the time in BCD, 0x07 is control, 0x08-0x3F are
// 56 bytes of battery-backed RAM. The clock starts at the host computer's
// local time and advances with simulated time.

const bcd = (n) => ((Math.floor(n / 10) << 4) | (n % 10)) & 0xff;
const unbcd = (b) => (b >> 4) * 10 + (b & 0x0f);

export class Ds1307 {
  static pins = ['GND', '5V', 'SDA', 'SCL', 'SQW'];
  static address = 0x68;

  constructor(ctx) {
    this.ctx = ctx;
    this.regs = new Uint8Array(64);
    this.pointer = 0;
    this.firstByte = false;
    this.timeWritten = false;
    this.halted = false;
    const now = ctx.startTime ?? new Date();
    this.setTime({
      year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(),
      hour: now.getHours(), minute: now.getMinutes(), second: now.getSeconds(),
    });
  }

  attach() {
    if (!this.ctx.onI2CBus('SDA', 'SCL')) {
      this.ctx.warn(`DS1307 "${this.ctx.id}" SDA/SCL are not wired to the board's I2C pins.`);
      return;
    }
    this.ctx.i2c.add(Ds1307.address, this);
  }

  // Set the clock (used at start, by register writes, and by tests).
  setTime({ year, month, day, hour, minute, second }) {
    this.baseMs = Date.UTC(year, month - 1, day, hour, minute, second);
    this.baseSimMs = this.ctx.timeMs();
  }

  nowMs() {
    const elapsed = this.halted ? 0 : this.ctx.timeMs() - this.baseSimMs;
    return this.baseMs + Math.floor(elapsed / 1000) * 1000;
  }

  // The Arduino was reset but the clock has its own battery: carry on from `before`'s time
  // (to the millisecond, so the next second ticks on time) and keep its RAM and control byte.
  keepFrom(before) {
    this.regs.set(before.regs);
    this.halted = before.halted;
    const elapsed = before.halted ? 0 : before.ctx.timeMs() - before.baseSimMs;
    const whole = Math.floor(elapsed / 1000) * 1000;
    this.baseMs = before.baseMs + whole;
    this.baseSimMs = this.ctx.timeMs() - (elapsed - whole);
  }

  refreshTimeRegisters() {
    const d = new Date(this.nowMs());
    this.regs[0] = bcd(d.getUTCSeconds()) | (this.halted ? 0x80 : 0);
    this.regs[1] = bcd(d.getUTCMinutes());
    this.regs[2] = bcd(d.getUTCHours());           // 24-hour mode
    this.regs[3] = d.getUTCDay() + 1;
    this.regs[4] = bcd(d.getUTCDate());
    this.regs[5] = bcd(d.getUTCMonth() + 1);
    this.regs[6] = bcd(d.getUTCFullYear() % 100);
  }

  applyTimeRegisters() {
    const r = this.regs;
    this.halted = !!(r[0] & 0x80);
    let hour = r[2] & 0x40
      ? (unbcd(r[2] & 0x1f) % 12) + (r[2] & 0x20 ? 12 : 0)   // 12-hour mode
      : unbcd(r[2] & 0x3f);
    if (hour > 23) hour = 0;
    this.setTime({
      year: 2000 + unbcd(r[6]), month: unbcd(r[5] & 0x1f), day: unbcd(r[4] & 0x3f),
      hour, minute: unbcd(r[1] & 0x7f), second: unbcd(r[0] & 0x7f),
    });
  }

  // ---- I2C device interface ----

  i2cConnect(write) {
    this.firstByte = write;
    if (!write) this.refreshTimeRegisters();
    return true;
  }

  i2cWrite(value) {
    if (this.firstByte) {
      this.pointer = value & 0x3f;
      this.firstByte = false;
      return true;
    }
    if (this.pointer <= 6 && !this.timeWritten) {
      this.refreshTimeRegisters();
      this.timeWritten = true;
    }
    this.regs[this.pointer] = value;
    this.pointer = (this.pointer + 1) & 0x3f;
    return true;
  }

  i2cRead() {
    const value = this.regs[this.pointer];
    this.pointer = (this.pointer + 1) & 0x3f;
    return value;
  }

  i2cStop() {
    if (this.timeWritten) {
      this.timeWritten = false;
      this.applyTimeRegisters();
    }
  }

  // Battery-backed RAM, 0-55 (RTClib's readnvram/writenvram addresses).
  nvram(index, value) {
    if (value !== undefined) this.regs[8 + index] = value;
    return this.regs[8 + index];
  }

  state() {
    return {};
  }
}
