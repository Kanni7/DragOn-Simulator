// SPI parts: a 240x320 ILI9341 TFT with an FT6206 capacitive touch controller
// (like Adafruit's 2.8" cap-touch display), and a microSD card.
//
// SPI devices get whole bytes from the AVR's SPI unit (see Simulation): they
// read their own chip-select (and D/C) pins from the circuit, and answer with
// the byte they put on MISO, or null when they leave MISO alone.
//
// Sources: ILI9341 datasheet (Ilitek, v1.11) for the command set;
// FocalTech FT6206 application note for the touch registers; SD Physical Layer
// Simplified Specification v9 (SPI mode, chapter 7) for the card.

import { buildSdImage, CARD_SECTORS } from '../fat.mjs';

export const TFT_WIDTH = 240;
export const TFT_HEIGHT = 320;

// ---------------------------------------------------------------- ILI9341 + FT6206

// Parameter bytes that follow each command we act on (others are accepted and ignored).
const MADCTL_MY = 0x80, MADCTL_MX = 0x40, MADCTL_MV = 0x20, MADCTL_BGR = 0x08;

export class Ili9341CapTouch {
  static pins = ['VCC', 'GND', 'CS', 'RST', 'D/C', 'MOSI', 'SCK', 'LED', 'MISO', 'SCL', 'SDA'];
  static touchAddress = 0x38;

  constructor(ctx) {
    this.ctx = ctx;
    // Panel memory as shown on screen (portrait, 240 wide), RGB565.
    this.pixels = new Uint16Array(TFT_WIDTH * TFT_HEIGHT);
    this.version = 0;
    this.reset();
    // Touch controller registers.
    this.touch = null;                 // { x, y } in raw touch-panel coordinates while touched
    this.touchRegs = new Uint8Array(256);
    this.touchRegs[0x80] = 128;        // threshold (FT62XX_DEFAULT_THRESHOLD)
    this.touchRegs[0x88] = 10;         // point rate
    this.touchRegs[0xa3] = 0x06;       // chip ID: FT6206
    this.touchRegs[0xa6] = 0x10;       // firmware version
    this.touchRegs[0xa8] = 0x11;       // vendor ID: FocalTech
    this.pointer = 0;
    this.firstWrite = false;
  }

  reset() {
    this.command = null;
    this.params = [];
    this.madctl = 0;
    this.xs = 0; this.xe = TFT_WIDTH - 1;
    this.ys = 0; this.ye = TFT_HEIGHT - 1;
    this.col = 0; this.page = 0;
    this.pixelHigh = null;
    this.on = false;
    this.sleeping = true;
    this.inverted = false;
    this.scroll = 0;
    this.version++;
  }

  attach() {
    if (!this.ctx.spi.connected('SCK', 'MOSI', 'MISO')) {
      this.ctx.warn(`ILI9341 "${this.ctx.id}": SCK/MOSI/MISO are not wired to the board's SPI pins.`);
    } else {
      this.ctx.spi.add(this);
    }
    if (this.ctx.onI2CBus('SDA', 'SCL')) this.ctx.i2c.add(Ili9341CapTouch.touchAddress, this);
  }

  // ---------- SPI (display) ----------

  spiTransfer(byte) {
    if (this.ctx.level('CS') !== 'low') return null;
    if (this.ctx.level('D/C') === 'low') this.startCommand(byte);
    else this.data(byte);
    return null;                       // display reads are not modelled; MISO left alone
  }

  startCommand(cmd) {
    this.command = cmd;
    this.params = [];
    this.pixelHigh = null;
    switch (cmd) {
      case 0x01: this.reset(); break;                                   // SWRESET
      case 0x10: this.sleeping = true; break;                           // SLPIN
      case 0x11: this.sleeping = false; break;                          // SLPOUT
      case 0x20: this.inverted = false; this.version++; break;          // INVOFF
      case 0x21: this.inverted = true; this.version++; break;           // INVON
      case 0x28: this.on = false; this.version++; break;                // DISPOFF
      case 0x29: this.on = true; this.version++; break;                 // DISPON
      case 0x2c: this.col = this.xs; this.page = this.ys; break;        // RAMWR: start at the window corner
      default: break;
    }
  }

  data(byte) {
    const cmd = this.command;
    if (cmd === 0x2c || cmd === 0x3c) {                                 // RAMWR / RAMWRC: pixel data
      if (this.pixelHigh === null) { this.pixelHigh = byte; return; }
      this.writePixel((this.pixelHigh << 8) | byte);
      this.pixelHigh = null;
      return;
    }
    this.params.push(byte);
    const p = this.params;
    switch (cmd) {
      case 0x2a:                                                         // CASET
        if (p.length === 4) { this.xs = (p[0] << 8) | p[1]; this.xe = (p[2] << 8) | p[3]; }
        break;
      case 0x2b:                                                         // PASET
        if (p.length === 4) { this.ys = (p[0] << 8) | p[1]; this.ye = (p[2] << 8) | p[3]; }
        break;
      case 0x36:                                                         // MADCTL
        if (p.length === 1) this.madctl = p[0];
        break;
      case 0x37:                                                         // VSCRSADD
        if (p.length === 2) { this.scroll = ((p[0] << 8) | p[1]) % TFT_HEIGHT; this.version++; }
        break;
      default: break;
    }
  }

  writePixel(color) {
    // Frame-memory address (column, page) -> panel pixel. Adafruit's driver uses
    // MADCTL = MX|BGR for its upright portrait rotation 0, so MX=1 is "not mirrored" here.
    const m = this.madctl;
    let x = this.col;
    let y = this.page;
    if (m & MADCTL_MV) { const t = x; x = y; y = t; }
    if (!(m & MADCTL_MX)) x = TFT_WIDTH - 1 - x;
    if (m & MADCTL_MY) y = TFT_HEIGHT - 1 - y;
    if (x >= 0 && x < TFT_WIDTH && y >= 0 && y < TFT_HEIGHT) {
      // With BGR set the controller swaps red and blue to suit the BGR panel: colours appear as sent.
      this.pixels[y * TFT_WIDTH + x] = m & MADCTL_BGR ? color : swapRedBlue(color);
      this.version++;
    }
    // Advance within the window: columns first, then pages; wrap at the end.
    if (this.col < this.xe) {
      this.col++;
    } else {
      this.col = this.xs;
      this.page = this.page < this.ye ? this.page + 1 : this.ys;
    }
  }

  // ---------- I2C (touch) ----------

  i2cConnect() {
    this.firstWrite = true;
    return true;
  }

  i2cWrite(byte) {
    if (this.firstWrite) {
      this.pointer = byte;
      this.firstWrite = false;
    } else {
      if (this.pointer === 0x00 || this.pointer === 0x80 || this.pointer === 0x88) this.touchRegs[this.pointer] = byte;
      this.pointer = (this.pointer + 1) & 0xff;
    }
    return true;
  }

  i2cRead() {
    this.refreshTouchRegisters();
    const value = this.touchRegs[this.pointer];
    this.pointer = (this.pointer + 1) & 0xff;
    return value;
  }

  i2cStop() {}

  refreshTouchRegisters() {
    const r = this.touchRegs;
    r[0x02] = this.touch ? 1 : 0;                       // TD_STATUS: number of touch points
    const x = this.touch?.x ?? 0;
    const y = this.touch?.y ?? 0;
    r[0x03] = (this.touch ? 0x80 : 0x40) | ((x >> 8) & 0x0f);   // event: contact / lift up
    r[0x04] = x & 0xff;
    r[0x05] = (0 << 4) | ((y >> 8) & 0x0f);              // touch ID 0
    r[0x06] = y & 0xff;
    r[0x07] = 0; r[0x08] = 0;                            // weight, area
    r[0x09] = 0xff; r[0x0a] = 0xff; r[0x0b] = 0xff; r[0x0c] = 0xff;   // second point: none
  }

  // ---------- user input ----------

  // { type: 'touch', x, y } in screen pixels (portrait, as drawn); { type: 'release' }.
  // The touch panel's raw axes run opposite to the display's rotation 0 (as on
  // Adafruit's 2.8" cap-touch boards, whose examples map 0..240 -> 240..0).
  input(event) {
    if (event.type === 'touch') {
      const sx = Math.max(0, Math.min(TFT_WIDTH - 1, Math.round(event.x)));
      const sy = Math.max(0, Math.min(TFT_HEIGHT - 1, Math.round(event.y)));
      this.touch = { x: TFT_WIDTH - sx, y: TFT_HEIGHT - sy };
    } else if (event.type === 'release') {
      this.touch = null;
    }
  }

  // ---------- reading the screen ----------

  // RGB565 at a screen position, with display on/off, inversion and scrolling applied.
  pixel(x, y) {
    if (!this.on) return 0;
    const row = (y + this.scroll) % TFT_HEIGHT;
    const c = this.pixels[row * TFT_WIDTH + x];
    return this.inverted ? ~c & 0xffff : c;
  }

  rgb(x, y) {
    const c = this.pixel(x, y);
    return [((c >> 11) & 0x1f) * 255 / 31, ((c >> 5) & 0x3f) * 255 / 63, (c & 0x1f) * 255 / 31].map(Math.round);
  }

  state() {
    return { version: this.version, pixels: this.pixels, on: this.on, inverted: this.inverted, scroll: this.scroll, touching: !!this.touch };
  }
}

function swapRedBlue(c) {
  return ((c & 0x1f) << 11) | (c & 0x07e0) | ((c >> 11) & 0x1f);
}

// ---------------------------------------------------------------- microSD card (SPI mode)

const R1_IDLE = 0x01;
const R1_ILLEGAL = 0x04;

export class MicroSdCard {
  static pins = ['CD', 'DO', 'GND', 'SCK', 'VCC', 'DI', 'CS'];

  constructor(ctx) {
    this.ctx = ctx;
    this.image = buildSdImage(ctx.sdFiles?.files ?? [], ctx.sdFiles?.dirs ?? []);
    this.out = [];             // bytes queued for MISO
    this.cmd = [];             // command frame being received
    this.idle = true;
    this.appCmd = false;
    this.write = null;         // { sector, bytes: [], started } while receiving a data block
    this.reads = 0;
    this.writes = 0;
  }

  // The Arduino was reset: the card keeps what was written to it.
  keepFrom(before) {
    this.image = before.image;
  }

  attach() {
    if (!this.ctx.spi.connected('SCK', 'DI', 'DO')) {
      this.ctx.warn(`microSD card "${this.ctx.id}": SCK/DI/DO are not wired to the board's SPI pins.`);
      return;
    }
    this.ctx.spi.add(this);
  }

  spiTransfer(byte) {
    if (this.ctx.level('CS') !== 'low') return null;

    // Receiving a block for CMD24 (after the host has read the command's R1).
    if (this.write && this.out.length) return this.out.shift();
    if (this.write && !this.write.started && (byte & 0xc0) === 0x40) this.write = null;   // host gave up: new command
    if (this.write) {
      const w = this.write;
      if (!w.started) {
        if (byte === 0xfe) w.started = true;              // start-block token
        return 0xff;
      }
      w.bytes.push(byte);
      if (w.bytes.length === 512 + 2) {                   // data + CRC
        this.image.write(w.sector, Uint8Array.from(w.bytes.slice(0, 512)));
        this.writes++;
        this.write = null;
        this.out.push(0xe5, 0x00, 0x00);                  // data accepted, then busy while "programming"
      }
      return 0xff;
    }

    // A new command frame (01xxxxxx) starts while idle on the bus.
    if (this.cmd.length === 0 && (byte & 0xc0) === 0x40) {
      this.out.length = 0;
      this.cmd.push(byte);
      return 0xff;
    }
    if (this.cmd.length > 0) {
      this.cmd.push(byte);
      if (this.cmd.length === 6) {
        this.execute(this.cmd[0] & 0x3f, ((this.cmd[1] << 24) | (this.cmd[2] << 16) | (this.cmd[3] << 8) | this.cmd[4]) >>> 0);
        this.cmd = [];
      }
      return 0xff;
    }
    return this.out.length ? this.out.shift() : 0xff;
  }

  execute(cmd, arg) {
    const r1 = () => (this.idle ? R1_IDLE : 0x00);
    const app = this.appCmd;
    this.appCmd = false;
    if (app && cmd === 41) {                               // ACMD41: start initialisation
      this.idle = false;
      this.out.push(0x00);
      return;
    }
    switch (cmd) {
      case 0: this.idle = true; this.out.push(R1_IDLE); break;                          // GO_IDLE_STATE
      case 8: this.out.push(r1(), 0x00, 0x00, (arg >> 8) & 0x0f, arg & 0xff); break;     // SEND_IF_COND (R7 echo)
      case 55: this.appCmd = true; this.out.push(r1()); break;                         // APP_CMD
      case 58: this.out.push(r1(), 0xc0, 0xff, 0x80, 0x00); break;                     // READ_OCR: powered up, SDHC
      case 59: case 16: this.out.push(r1()); break;                                    // CRC_ON_OFF, SET_BLOCKLEN
      case 9: this.out.push(r1(), 0xff, 0xfe, ...this.csd(), 0xff, 0xff); break;       // SEND_CSD
      case 10: this.out.push(r1(), 0xff, 0xfe, ...this.cid(), 0xff, 0xff); break;      // SEND_CID
      case 13: this.out.push(r1(), 0x00); break;                                       // SEND_STATUS (R2)
      case 12: this.out.push(0xff, r1()); break;                                       // STOP_TRANSMISSION
      case 17: {                                                                      // READ_SINGLE_BLOCK (SDHC: block address)
        if (arg >= CARD_SECTORS) { this.out.push(0x40); break; }                       // address error
        this.reads++;
        this.out.push(0x00, 0xff, 0xfe, ...this.image.read(arg), 0xff, 0xff);
        break;
      }
      case 24: {                                                                      // WRITE_BLOCK
        if (arg >= CARD_SECTORS) { this.out.push(0x40); break; }
        this.out.push(0x00);
        this.write = { sector: arg, bytes: [], started: false };
        break;
      }
      default: this.out.push(r1() | R1_ILLEGAL); break;
    }
  }

  // CSD version 2.0 (SDHC): capacity = (C_SIZE + 1) x 512 KiB.
  csd() {
    const cSize = Math.ceil(CARD_SECTORS / 1024) - 1;
    return [0x40, 0x0e, 0x00, 0x32, 0x5b, 0x59, 0x00, (cSize >> 16) & 0x3f, (cSize >> 8) & 0xff, cSize & 0xff, 0x7f, 0x80, 0x0a, 0x40, 0x00, 0x01];
  }

  cid() {
    return [0x00, 0x52, 0x45, ...[...'RELSD'].map((c) => c.charCodeAt(0)), 0x10, 0x00, 0x00, 0x00, 0x01, 0x01, 0x9c, 0x01];
  }

  state() {
    return { reads: this.reads, writes: this.writes };
  }
}
