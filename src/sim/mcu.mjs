// AVR microcontrollers built from avr8js peripherals:
// ATmega328P (Uno / Nano) and ATmega2560 (Mega).

import {
  CPU, avrInstruction, AVRTimer, timer0Config, timer1Config, timer2Config,
  AVRIOPort, portAConfig, portBConfig, portCConfig, portDConfig, portEConfig, portFConfig,
  portGConfig, portHConfig, portJConfig, portKConfig, portLConfig,
  AVRUSART, usart0Config, AVRADC, adcConfig, AVRTWI, twiConfig, AVRSPI, spiConfig,
  AVREEPROM, EEPROMMemoryBackend, eepromConfig, PinState,
} from 'avr8js';
import { loadHex } from './intelhex.mjs';

// ---------------------------------------------------------------- ATmega2560
// avr8js ships ATmega328P register maps only. The ATmega2560 keeps the same
// register addresses for timer0/1/2, USART0, SPI, TWI, ADC and EEPROM, but its
// interrupt vector table is different and it adds timers 3, 4 and 5.
// Vector numbers: ATmega2560 datasheet, table 14-1. Each vector is a 2-word
// JMP, so its word address is 2 x the vector number (as in avr8js's configs).
const vec = (n) => n * 2;

// 16-bit timers 1, 3, 4, 5 have a third compare unit (C).
const timer16Bits = { OCFC: 0x08, OCIEC: 0x08 };

function mega16BitTimer(base, { TIMSK, TIFR, vector, oc, t }) {
  return {
    ...timer1Config,
    ...timer16Bits,
    TCCRA: base, TCCRB: base + 1, TCCRC: base + 2,
    TCNT: base + 4, ICR: base + 6, OCRA: base + 8, OCRB: base + 10, OCRC: base + 12,
    TIMSK, TIFR,
    captureInterrupt: vec(vector), compAInterrupt: vec(vector + 1), compBInterrupt: vec(vector + 2),
    compCInterrupt: vec(vector + 3), ovfInterrupt: vec(vector + 4),
    compPortA: oc.port.PORT, compPinA: oc.pins[0],
    compPortB: oc.port.PORT, compPinB: oc.pins[1],
    compPortC: oc.port.PORT, compPinC: oc.pins[2],
    externalClockPort: t.port.PORT, externalClockPin: t.pin,
  };
}

export const MEGA_TIMERS = [
  // Timer 0: OC0A = PB7, OC0B = PG5, T0 = PD7.
  {
    ...timer0Config,
    compAInterrupt: vec(21), compBInterrupt: vec(22), ovfInterrupt: vec(23),
    compPortA: portBConfig.PORT, compPinA: 7, compPortB: portGConfig.PORT, compPinB: 5,
    externalClockPort: portDConfig.PORT, externalClockPin: 7,
  },
  // Timer 1: OC1A/B/C = PB5/6/7, T1 = PD6.
  mega16BitTimer(0x80, { TIMSK: 0x6f, TIFR: 0x36, vector: 16, oc: { port: portBConfig, pins: [5, 6, 7] }, t: { port: portDConfig, pin: 6 } }),
  // Timer 2: OC2A = PB4, OC2B = PH6.
  {
    ...timer2Config,
    compAInterrupt: vec(13), compBInterrupt: vec(14), ovfInterrupt: vec(15),
    compPortA: portBConfig.PORT, compPinA: 4, compPortB: portHConfig.PORT, compPinB: 6,
  },
  // Timer 3: OC3A/B/C = PE3/4/5, T3 = PE6.
  mega16BitTimer(0x90, { TIMSK: 0x71, TIFR: 0x38, vector: 31, oc: { port: portEConfig, pins: [3, 4, 5] }, t: { port: portEConfig, pin: 6 } }),
  // Timer 4: OC4A/B/C = PH3/4/5, T4 = PH7.
  mega16BitTimer(0xa0, { TIMSK: 0x72, TIFR: 0x39, vector: 41, oc: { port: portHConfig, pins: [3, 4, 5] }, t: { port: portHConfig, pin: 7 } }),
  // Timer 5: OC5A/B/C = PL3/4/5, T5 = PL2.
  mega16BitTimer(0x120, { TIMSK: 0x73, TIFR: 0x3a, vector: 46, oc: { port: portLConfig, pins: [3, 4, 5] }, t: { port: portLConfig, pin: 2 } }),
];

const MEGA_USART0 = { ...usart0Config, rxCompleteInterrupt: vec(25), dataRegisterEmptyInterrupt: vec(26), txCompleteInterrupt: vec(27) };
// ADC0-7 only: channels 8-15 (MUX5 in ADCSRB) are not modelled.
const MEGA_ADC = { ...adcConfig, adcInterrupt: vec(29) };
const MEGA_TWI = { ...twiConfig, twiInterrupt: vec(39) };
const MEGA_SPI = { ...spiConfig, spiInterrupt: vec(24) };
const MEGA_EEPROM = { ...eepromConfig, eepromReadyInterrupt: vec(30) };

// External interrupts: INT0-3 on PD0-3 (EICRA), INT4-7 on PE4-7 (EICRB), vectors 1-8.
const megaInt = (n) => ({
  EICR: n < 4 ? 0x69 : 0x6a, EIMSK: 0x3d, EIFR: 0x3c, index: n, iscOffset: (n % 4) * 2, interrupt: vec(n + 1),
});
// Pin-change interrupts: PCINT0-7 on port B (vector 9), PCINT16-23 on port K (vector 11).
// PCINT8-15 (PE0 + PJ0-6) span two ports and are not modelled.
const MEGA_PORTS = {
  A: portAConfig,
  B: { ...portBConfig, pinChange: { ...portBConfig.pinChange, pinChangeInterrupt: vec(9) } },
  C: { ...portCConfig, pinChange: undefined },
  D: { ...portDConfig, pinChange: undefined, externalInterrupts: [0, 1, 2, 3].map(megaInt) },
  E: { ...portEConfig, externalInterrupts: [null, null, null, null, ...[4, 5, 6, 7].map(megaInt)] },
  F: portFConfig,
  G: portGConfig,
  H: portHConfig,
  J: portJConfig,
  K: { ...portKConfig, pinChange: { ...portDConfig.pinChange, pinChangeInterrupt: vec(11) } },
  L: portLConfig,
};

// ---------------------------------------------------------------- chip table

const CHIPS = {
  atmega328p: {
    flashBytes: 0x8000,
    sramBytes: 8192,           // avr8js default, as before (the sketch sets SP to RAMEND itself)
    eepromBytes: 1024,
    timers: [timer0Config, timer1Config, timer2Config],
    ports: { B: portBConfig, C: portCConfig, D: portDConfig },
    usart: usart0Config, adc: adcConfig, twi: twiConfig, spi: spiConfig, eeprom: eepromConfig,
  },
  atmega2560: {
    flashBytes: 0x40000,
    // Data space ends at RAMEND = 0x21FF: 0x200 of registers + 8 KB SRAM.
    // avr8js adds 0x100 of register space itself.
    sramBytes: 0x2100,
    eepromBytes: 4096,
    timers: MEGA_TIMERS,
    ports: MEGA_PORTS,
    usart: MEGA_USART0, adc: MEGA_ADC, twi: MEGA_TWI, spi: MEGA_SPI, eeprom: MEGA_EEPROM,
  },
};

export class AvrMcu {
  // fakeRamBytes: data memory beyond the chip's own (Wokwi's "__fakeRamSize" board attribute).
  // On the Mega it is placed like external SRAM on the XMEM bus, right after the internal
  // 8 KB, so RAMEND becomes 0x200 + fakeRamBytes - 1. The firmware must be linked with
  // __stack at that address (see server/compile.mjs).
  constructor(hex, { mcu = 'atmega328p', clockHz = 16_000_000, fakeRamBytes = 0 } = {}) {
    const chip = CHIPS[mcu];
    if (!chip) throw new Error(`Unknown microcontroller "${mcu}"`);
    const flash = new Uint16Array(chip.flashBytes / 2);
    loadHex(hex, new Uint8Array(flash.buffer));
    this.name = mcu;
    this.clockHz = clockHz;
    const sramBytes = fakeRamBytes > 0 ? Math.max(chip.sramBytes, fakeRamBytes + 0x100) : chip.sramBytes;
    if (sramBytes + 0x100 > 0x10000) throw new Error('Data memory is limited to 64 KB');
    this.cpu = new CPU(flash, sramBytes);
    this.timers = chip.timers.map((cfg) => new AVRTimer(this.cpu, cfg));
    this.ports = Object.fromEntries(Object.entries(chip.ports).map(([name, cfg]) => [name, new AVRIOPort(this.cpu, cfg)]));
    this.usart = new AVRUSART(this.cpu, chip.usart, clockHz);
    this.adc = new AVRADC(this.cpu, chip.adc);
    this.twi = new AVRTWI(this.cpu, chip.twi, clockHz);
    this.spi = new AVRSPI(this.cpu, chip.spi, clockHz);
    this.eepromBackend = new EEPROMMemoryBackend(chip.eepromBytes);
    this.eeprom = new AVREEPROM(this.cpu, this.eepromBackend, chip.eeprom);
  }

  // 'high' | 'low' | 'input' | 'pullup'
  pinState(port, bit) {
    switch (this.ports[port].pinState(bit)) {
      case PinState.High: return 'high';
      case PinState.Low: return 'low';
      case PinState.InputPullUp: return 'pullup';
      default: return 'input';
    }
  }

  setInput(port, bit, value) {
    this.ports[port].setPin(bit, value);
  }

  step(count, shouldStop) {
    const cpu = this.cpu;
    const end = cpu.cycles + count;
    while (cpu.cycles < end && !shouldStop()) {
      avrInstruction(cpu);
      cpu.tick();
    }
  }
}

// Kept for existing callers.
export class Atmega328p extends AvrMcu {
  constructor(hex, clockHz = 16_000_000) {
    super(hex, { mcu: 'atmega328p', clockHz });
  }
}
