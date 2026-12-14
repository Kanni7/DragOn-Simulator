// One running board: the microcontroller emulator (avr8js for the Arduino boards,
// rp2040js for the Raspberry Pi Pico), the circuit, and every part model.
// Has no DOM dependency, so the browser UI and the Node tests share it.

import { ADCMuxInputType } from 'avr8js';
import { AvrMcu } from './mcu.mjs';
import { PicoMcu } from './pico.mjs';
import { BOARDS, boardPinNames, canonicalPin } from './boards.mjs';
import { Netlist, parseOhms } from './netlist.mjs';
import { DutyTracker } from './duty.mjs';
import { I2CBus } from './i2c.mjs';
import { Board } from './parts/basic.mjs';
import { PART_TYPES, partPins } from './parts/index.mjs';
import { parseDiagram } from './diagram.mjs';

// Wokwi's "__fakeRamSize" board attribute: extra data memory for sketches bigger than the chip's RAM.
export function fakeRamSize(boardPart) {
  const n = Number(boardPart?.attrs?.__fakeRamSize);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 0xfe00) : 0;
}

// The board's reset button: the same firmware starts again from the beginning, in the same
// circuit, without compiling again. As on a real board the chip's EEPROM keeps its contents,
// and so do parts with memory of their own (the DS1307's clock and RAM, the microSD card);
// every other part starts afresh. Stops `sim` and returns the new Simulation.
export function resetSimulation(sim) {
  sim.stop();
  const next = new Simulation({ ...sim.options, eeprom: sim.mcu.eepromBackend?.memory });
  for (const [id, model] of next.parts) {
    const before = sim.parts.get(id);
    if (before?.type === model.type) model.keepFrom?.(before);
  }
  return next;
}

export class Simulation {
  // Arduino boards: hex = the compiled sketch (Intel HEX).
  // Pico: pico = { bootrom, firmware, program }: the RP2040 boot ROM, MicroPython's .uf2 and main.py.
  // sdFiles: { files: [{ path, data: Uint8Array }], dirs: [...] } for microSD cards in the diagram.
  // eeprom: EEPROM contents to start with (default: erased, all 0xFF).
  constructor(options = {}) {
    const { hex, pico, diagram, onSerial, onLedChange, onPinChange, rtcStartTime, sdFiles, eeprom } = options;
    this.options = { hex, pico, onSerial, onLedChange, onPinChange, rtcStartTime, sdFiles };   // for resetSimulation(); setDiagram() adds the diagram
    const boardPart = (diagram?.parts ?? []).find((p) => BOARDS[p?.type]);
    this.boardType = boardPart?.type ?? 'wokwi-arduino-uno';
    this.boardDef = BOARDS[this.boardType];
    this.fakeRamBytes = fakeRamSize(boardPart);
    this.sdFiles = sdFiles;
    this.clockHz = this.boardDef.clockHz;
    this.stopped = false;
    this.rtcStartTime = rtcStartTime;
    this.onSerial = onSerial ?? (() => {});
    this.onLedChange = onLedChange ?? (() => {});
    this.onPinChange = onPinChange ?? (() => {});
    if (this.boardDef.mcu === 'rp2040') this.startPico(pico);
    else this.startAvr(hex, eeprom);
    for (const [name, port] of Object.entries(this.mcu.ports)) {
      port.addListener(() => this.onPortChange(name));
    }
    this.setDiagram(diagram);
  }

  // Raspberry Pi Pico running MicroPython. Serial is the USB port; I2C and SPI parts are not connected yet.
  startPico(pico) {
    if (!pico?.bootrom || !pico?.firmware) throw new Error('The Pico needs its boot ROM and the MicroPython firmware');
    this.mcu = new PicoMcu({ ...pico, onSerial: (text) => { if (!this.stopped) this.onSerial(text); } });
    this.cpu = this.mcu.cpu;
    this.i2c = { devices: new Map(), add() {} };
    this.spiDevices = [];
    this.adcNets = [];
    // ADC0-2 read GP26-28; ADC4 is the chip's temperature sensor (27 °C gives 0.706 V).
    const adc = this.mcu.rp2040.adc;
    const read = adc.onADCRead;
    adc.onADCRead = (channel) => {
      const volts = channel === 4 ? 0.706 : this.channelVolts(channel);
      adc.channelValues[channel] = Math.min(Math.max(Math.round((volts / 3.3) * 4095), 0), 4095);
      read(channel);
    };
    this.analogNoise = Array.from({ length: 4 }, () => 0.05 + Math.random() * 0.3);
  }

  startAvr(hex, eeprom) {
    this.mcu = new AvrMcu(hex, { mcu: this.boardDef.mcu, clockHz: this.boardDef.clockHz, fakeRamBytes: this.fakeRamBytes });
    if (eeprom) {
      const memory = this.mcu.eepromBackend.memory;
      memory.set(eeprom.subarray(0, memory.length));
    }
    this.cpu = this.mcu.cpu;
    this.mcu.usart.onByteTransmit = (byte) => { if (!this.stopped) this.onSerial(String.fromCharCode(byte)); };
    // Text typed into the serial monitor, delivered one byte per frame time.
    this.rxQueue = [];
    this.mcu.usart.onRxComplete = () => this.pumpSerial();
    this.mcu.usart.onConfigurationChange = () => this.pumpSerial();
    this.i2c = new I2CBus(this.mcu.twi);
    // SPI: every byte the AVR shifts out goes to each device on the bus; a selected
    // device answers with its MISO byte (null = not driving MISO, which then reads 0xFF).
    this.spiDevices = [];
    this.mcu.spi.onByte = (value) => {
      let reply = null;
      for (const device of this.spiDevices) {
        const out = device.spiTransfer(value);
        if (out !== null && out !== undefined) reply = reply === null ? out : reply & out;
      }
      const spi = this.mcu.spi;
      this.cpu.addClockEvent(() => spi.completeTransfer(reply ?? 0xff), spi.transferCycles);
    };
    // A floating analog input reads a stray voltage (sketches use it for randomSeed()).
    this.analogNoise = Array.from({ length: 16 }, () => 0.5 + Math.random() * 4);
    this.adcNets = [];
    const adc = this.mcu.adc;
    adc.onADCRead = (input) => {
      let volts = 0;
      if (input.type === ADCMuxInputType.SingleEnded) volts = this.channelVolts(input.channel);
      else if (input.type === ADCMuxInputType.Constant) volts = input.voltage;
      else if (input.type === ADCMuxInputType.Differential) {
        volts = input.gain * (this.channelVolts(input.positiveChannel) - this.channelVolts(input.negativeChannel));
      } else if (input.type === ADCMuxInputType.Temperature) volts = 0.378125;   // 25 °C
      const raw = Math.min(Math.max(Math.floor((volts / adc.referenceVoltage) * 1024), 0), 1023);
      this.cpu.addClockEvent(() => adc.completeADCRead(raw), adc.sampleCycles);
    };
  }

  get timeMs() {
    return (this.cpu.cycles / this.clockHz) * 1000;
  }

  // ---------- circuit construction ----------

  setDiagram(diagram) {
    // A copy: editing the circuit during a run must not change what a reset starts again.
    this.options.diagram = structuredClone(diagram);
    const { board, byId, connections, warnings } = parseDiagram(diagram);
    const net = new Netlist({ vcc: this.boardDef.logicVolts ?? 5 });
    this.boardId = board?.id ?? 'board';
    const def = this.boardDef;

    // Board pins: aliases, ground rail, power rail.
    for (const pin of boardPinNames(def)) net.endpoint(`${this.boardId}:${pin}`);
    for (const [alias, pin] of Object.entries(def.aliases)) net.wire(`${this.boardId}:${alias}`, `${this.boardId}:${pin}`);
    for (const g of def.ground.slice(1)) net.wire(`${this.boardId}:${g}`, `${this.boardId}:${def.ground[0]}`);

    // Part pins and their internal links.
    for (const part of byId.values()) {
      if (part === board) continue;
      const spec = PART_TYPES[part.type];
      for (const pin of partPins(part.type, part.attrs) ?? []) net.endpoint(`${part.id}:${pin}`);
      for (const [a, b] of spec?.wires ?? []) net.wire(`${part.id}:${a}`, `${part.id}:${b}`);
      if (spec?.resistor) net.resistor(`${part.id}:${spec.resistor[0]}`, `${part.id}:${spec.resistor[1]}`, parseOhms(part.attrs?.value));
    }

    for (const conn of connections) net.wire(conn[0], conn[1]);

    // Part models: declare switches, then freeze the topology, then attach.
    this.i2c.devices.clear();
    this.spiDevices = [];
    const models = new Map();
    for (const part of byId.values()) {
      const Model = part === board ? Board : PART_TYPES[part.type]?.model;
      if (!Model) continue;
      const ctx = this.makeContext(part, net, warnings);
      const model = new Model(ctx);
      model.type = part.type;
      model.declare?.();
      models.set(part.id, model);
    }
    net.freeze();
    this.net = net;

    // Fixed drivers: ground and power rails.
    for (const g of def.ground) net.setDriver(net.netOf(`${this.boardId}:${g}`), 'rail', 'low');
    for (const p of def.power) net.setDriver(net.netOf(`${this.boardId}:${p}`), 'rail', def.powerVolts?.[p] ?? 'high');

    // MCU pins drive their nets and read them back as inputs.
    this.mcuPins = new Map();
    this.portPins = Object.fromEntries(Object.keys(this.mcu.ports).map((p) => [p, []]));
    this.adcNets = [];
    for (const [name, map] of Object.entries(def.pins)) {
      const pin = { name, ...map, net: net.netOf(`${this.boardId}:${name}`), state: null };
      this.mcuPins.set(name, pin);
      this.portPins[map.port].push(pin);
      if (map.adc !== undefined) this.adcNets[map.adc] = pin.net;
      net.watch(pin.net, (level) => this.onNetLevel(pin, level));
    }
    for (const [name, channel] of Object.entries(def.analogOnly)) {
      this.adcNets[channel] = net.netOf(`${this.boardId}:${name}`);
    }
    for (const port of Object.keys(this.portPins)) this.onPortChange(port);

    for (const model of models.values()) model.attach?.();
    this.parts = models;

    // Sync every input with its net.
    for (const pin of this.mcuPins.values()) this.onNetLevel(pin, net.level(pin.net));

    this.warnings = warnings;
    return warnings;
  }

  makeContext(part, net, warnings) {
    const sim = this;
    const endpoint = (pin) => {
      if (part.type in BOARDS) return `${part.id}:${canonicalPin(this.boardDef, pin)}`;
      return `${part.id}:${pin}`;
    };
    return {
      id: part.id,
      attrs: part.attrs ?? {},
      board: this.boardDef,
      clockHz: this.clockHz,
      i2c: this.i2c,
      sdFiles: this.sdFiles,
      spi: {
        add: (device) => sim.spiDevices.push(device),
        // Are these part pins on the board's hardware SPI pins?
        connected: (sck, mosi, miso) => {
          const pins = this.boardDef.spi;
          const same = (a, b) => sim.net.netOf(endpoint(a)) === sim.net.netOf(`${sim.boardId}:${b}`);
          return !!pins && same(sck, pins.sck) && same(mosi, pins.mosi) && same(miso, pins.miso);
        },
      },
      startTime: this.rtcStartTime,
      cycles: () => sim.cpu.cycles,
      timeMs: () => sim.timeMs,
      // Run `fn` after `cycles` CPU cycles (propagation delays, timeouts).
      after: (cycles, fn) => sim.cpu.addClockEvent(() => { if (!sim.stopped) fn(); }, cycles),
      tracker: () => new DutyTracker(() => sim.cpu.cycles, sim.clockHz / 4),
      addSwitch: (a, b) => net.addSwitch(endpoint(a), endpoint(b)),
      setSwitch: (index, closed) => sim.net.setSwitch(index, closed),
      level: (pin) => sim.net.level(sim.net.netOf(endpoint(pin))),
      // Analog voltage on a pin (null when it floats).
      voltage: (pin) => sim.net.voltage(sim.net.netOf(endpoint(pin))),
      // What drives a pin: { volts, ohms } (a voltage behind a resistance), or null when it floats.
      source: (pin) => sim.net.source(sim.net.netOf(endpoint(pin))),
      watch: (pin, cb) => sim.net.watch(sim.net.netOf(endpoint(pin)), cb),
      drive: (pin, level) => sim.net.setDriver(sim.net.netOf(endpoint(pin)), `part:${part.id}:${pin}`, level),
      onI2CBus: (sda, scl) => {
        const { i2c } = this.boardDef;
        if (!i2c) return false;
        const same = (a, b) => sim.net.netOf(endpoint(a)) === sim.net.netOf(`${sim.boardId}:${b}`);
        return same(sda, i2c.sda) && same(scl, i2c.scl);
      },
      emit: (kind, value) => {
        if (kind === 'led') sim.onLedChange(part.id, value, sim.timeMs);
      },
      warn: (message) => warnings.push(message),
    };
  }

  // ---------- MCU <-> circuit ----------

  onPortChange(portName) {
    if (!this.net) return;
    for (const pin of this.portPins[portName]) {
      const state = this.mcu.pinState(pin.port, pin.bit);
      if (state === pin.state) continue;
      pin.state = state;
      const driver = state === 'high' || state === 'low' || state === 'pullup' || state === 'pulldown' ? state : null;
      this.net.setDriver(pin.net, 'mcu', driver);
      if (!this.stopped) this.onPinChange(pin.name, state === 'high' || state === 'low' ? state : 'input', this.timeMs);
    }
  }

  onNetLevel(pin, level) {
    if (level === 'high') this.mcu.setInput(pin.port, pin.bit, true);
    else if (level === 'low') this.mcu.setInput(pin.port, pin.bit, false);
  }

  // Voltage at an ADC channel's pin, read when the sketch calls analogRead().
  channelVolts(channel) {
    const n = this.adcNets[channel];
    const volts = n === undefined || !this.net ? null : this.net.voltage(n);
    return volts ?? this.analogNoise[channel] ?? 0;
  }

  // ---------- running ----------

  runCycles(count) {
    if (this.stopped) return 0;
    const start = this.cpu.cycles;
    this.mcu.step(count, () => this.stopped);
    return this.cpu.cycles - start;
  }

  runFor(ms) {
    return this.runCycles(Math.round((ms / 1000) * this.clockHz));
  }

  stop() {
    this.stopped = true;
  }

  // ---------- serial input ----------

  // Text typed into the serial monitor. MicroPython's prompt takes Enter as a carriage return.
  serialWrite(text) {
    if (this.boardDef.mcu === 'rp2040') {
      if (!this.stopped) this.mcu.send(new TextEncoder().encode(text.replace(/\r?\n/g, '\r')));
      return;
    }
    for (const byte of new TextEncoder().encode(text)) this.rxQueue.push(byte);
    this.pumpSerial();
  }

  pumpSerial() {
    const usart = this.mcu.usart;
    if (this.stopped || !this.rxQueue.length || usart.rxBusy || !usart.rxEnable) return;
    usart.writeByte(this.rxQueue.shift());
  }

  // ---------- parts ----------

  part(id) {
    return this.parts.get(id);
  }

  input(id, event) {
    this.parts.get(id)?.input?.(event);
  }

  // Visible state of every part, measured over the last `windowMs`.
  partStates(windowMs = 40) {
    const windowCycles = (windowMs / 1000) * this.clockHz;
    const out = {};
    for (const [id, model] of this.parts) out[id] = model.state?.(windowCycles) ?? {};
    return out;
  }

  pinLevel(name) {
    return this.net.level(this.net.netOf(`${this.boardId}:${canonicalPin(this.boardDef, name)}`));
  }
}
