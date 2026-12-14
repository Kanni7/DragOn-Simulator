// Raspberry Pi Pico (RP2040) on rp2040js (MIT, github.com/wokwi/rp2040js), running
// the official MicroPython firmware. Nothing is compiled: the firmware is
// MicroPython's own .uf2 file, and the student's program is typed into
// MicroPython over the Pico's USB serial port, the way Thonny runs a script.
//
// Exposes the same small surface as AvrMcu (cpu.cycles, cpu.addClockEvent,
// ports, pinState, setInput, step) so simulation.mjs drives the circuit the same way.

import { Simulator, USBCDC, GPIOPinState, ConsoleLogger, LogLevel } from 'rp2040js';

export const PICO_CLOCK_HZ = 125_000_000;   // MicroPython runs the RP2040 at 125 MHz
const CYCLE_NANOS = 1e9 / PICO_CLOCK_HZ;
const FLASH_START = 0x10000000;

// Copy a .uf2 file's 256-byte blocks into flash (UF2 format: github.com/microsoft/uf2).
export function loadUF2(uf2, flash) {
  const bytes = uf2 instanceof Uint8Array ? uf2 : new Uint8Array(uf2);
  let blocks = 0;
  for (let offset = 0; offset + 512 <= bytes.length; offset += 512) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 512);
    if (view.getUint32(0, true) !== 0x0a324655 || view.getUint32(4, true) !== 0x9e5d5157 || view.getUint32(508, true) !== 0x0ab16f30) continue;
    const address = view.getUint32(12, true) - FLASH_START;
    const size = view.getUint32(16, true);
    if (address < 0 || size > 476 || address + size > flash.length) throw new Error('The .uf2 file does not fit the Pico\'s flash');
    flash.set(bytes.subarray(offset + 32, offset + 32 + size), address);
    blocks++;
  }
  if (!blocks) throw new Error('Not a .uf2 firmware file');
  return blocks;
}

// MicroPython's raw REPL (docs.micropython.org, "Raw mode and raw-paste mode"):
// Ctrl-A enters it, the program follows, Ctrl-D runs it. MicroPython answers "OK",
// the program's output, Ctrl-D, any error (a traceback), Ctrl-D and ">". Ctrl-B then
// returns to the normal ">>>" prompt, printing the banner, as a real Pico does after main.py.
// The page only shows the program's output, its error and what follows.
class RawReplRunner {
  constructor(program, show) {
    this.program = new TextEncoder().encode(program.replace(/\r\n?/g, '\n'));
    this.show = show;
    this.phase = program.trim() ? 'boot' : 'repl';
    this.seen = '';
  }

  // Bytes to send when the USB serial port opens.
  start() {
    return this.phase === 'boot' ? [0x01] : [0x0d];   // Ctrl-A, or Enter for a fresh prompt
  }

  // Output from MicroPython; returns bytes to send in reply.
  receive(text) {
    let reply = [];
    for (const ch of text) {
      switch (this.phase) {
        case 'repl': this.show(ch); break;
        case 'boot':
          this.seen = (this.seen + ch).slice(-40);
          if (this.seen.endsWith('raw REPL; CTRL-B to exit\r\n>')) {
            this.phase = 'ok';
            this.seen = '';
            reply = [...this.program, 0x04];
          }
          break;
        case 'ok':
          this.seen = (this.seen + ch).slice(-2);
          if (this.seen === 'OK') this.phase = 'output';
          break;
        case 'output':
          if (ch === '\x04') this.phase = 'error'; else this.show(ch);
          break;
        case 'error':
          if (ch === '\x04') this.phase = 'end'; else this.show(ch);
          break;
        case 'end':
          if (ch === '>') { this.phase = 'repl'; reply = [0x02]; }   // Ctrl-B: back to the ">>>" prompt
          break;
        default:
      }
    }
    return reply;
  }
}

export class PicoMcu {
  // bootrom: the RP2040's 16 KB boot ROM (Uint8Array or ArrayBuffer); firmware: MicroPython's .uf2.
  // program: the student's main.py; onSerial(text): what the serial monitor shows.
  constructor({ bootrom, firmware, program = '', onSerial = () => {} }) {
    const host = new Simulator();
    this.clock = host.clock;
    this.rp2040 = host.rp2040;
    this.rp2040.logger = new ConsoleLogger(LogLevel.Error);
    const rom = bootrom instanceof Uint8Array ? bootrom : new Uint8Array(bootrom);
    this.rp2040.loadBootrom(new Uint32Array(rom.buffer.slice(rom.byteOffset, rom.byteOffset + rom.byteLength)));
    loadUF2(firmware, this.rp2040.flash);
    this.rp2040.core.PC = FLASH_START;
    this.name = 'rp2040';
    this.clockHz = PICO_CLOCK_HZ;

    const clock = this.clock;
    this.cpu = {
      get cycles() { return clock.nanos / CYCLE_NANOS; },
      addClockEvent: (fn, cycles) => clock.createAlarm(fn).schedule(Math.max(0, cycles) * CYCLE_NANOS),
    };
    // One "port" with all 30 GPIOs: a change on any pin re-reads them (like an AVR port).
    this.ports = { GPIO: { addListener: (cb) => { for (const pin of this.rp2040.gpio) pin.addListener(cb); } } };

    // USB serial: bytes to the Pico wait in `queue` until the USB FIFO has room.
    this.queue = [];
    this.runner = new RawReplRunner(program, onSerial);
    this.cdc = new USBCDC(this.rp2040.usbCtrl);
    this.cdc.onDeviceConnected = () => { this.connected = true; this.send(this.runner.start()); };
    this.cdc.onSerialData = (data) => {
      const reply = this.runner.receive(new TextDecoder().decode(data));
      if (reply.length) this.send(reply);
    };
  }

  send(bytes) {
    for (const b of bytes) this.queue.push(b);
    this.pump();
  }

  pump() {
    const { cdc, queue } = this;
    while (queue.length && !cdc.txFIFO.full) cdc.sendSerialByte(queue.shift());
  }

  // 'high' | 'low' | 'input' | 'pullup' | 'pulldown'
  pinState(port, bit) {
    switch (this.rp2040.gpio[bit].value) {
      case GPIOPinState.High: return 'high';
      case GPIOPinState.Low: return 'low';
      case GPIOPinState.InputPullUp: return 'pullup';
      case GPIOPinState.InputPullDown: return 'pulldown';
      default: return 'input';
    }
  }

  setInput(port, bit, value) {
    this.rp2040.gpio[bit].setInputValue(value);
  }

  // Run for `count` cycles of the 125 MHz clock. While the CPU sleeps (time.sleep()
  // waits for an interrupt) time jumps to the next timer event.
  step(count, shouldStop) {
    const { rp2040, clock } = this;
    const core = rp2040.core;
    const end = clock.nanos + count * CYCLE_NANOS;
    let n = 0;
    while (clock.nanos < end) {
      if (core.waiting) clock.tick(Math.max(0, Math.min(clock.nanosToNextAlarm, end - clock.nanos)) || CYCLE_NANOS);
      else clock.tick(core.executeInstruction() * CYCLE_NANOS);
      if ((++n & 0x3ff) === 0) {
        if (this.queue.length) this.pump();
        if (shouldStop()) break;
      }
    }
    if (this.queue.length) this.pump();
  }
}
