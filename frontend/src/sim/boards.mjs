// Board definitions: header pin name -> MCU port/bit, plus power pins.
// Pin names match the pinInfo names of the matching wokwi-elements component,
// so a diagram can reference e.g. "uno:13" or "nano:GND.1".

function atmega328Pins() {
  const pins = {};
  for (let i = 0; i <= 7; i++) pins[String(i)] = { port: 'D', bit: i };
  for (let i = 8; i <= 13; i++) pins[String(i)] = { port: 'B', bit: i - 8 };
  for (let i = 0; i <= 5; i++) pins[`A${i}`] = { port: 'C', bit: i, adc: i };
  return pins;
}

const uno = {
  name: 'Arduino Uno',
  logicVolts: 5,
  fqbn: 'arduino:avr:uno',
  mcu: 'atmega328p',
  clockHz: 16_000_000,
  pins: atmega328Pins(),
  // Extra header positions that are the same electrical pin.
  aliases: { 'A4.2': 'A4', 'A5.2': 'A5' },
  analogOnly: {},
  ground: ['GND.1', 'GND.2', 'GND.3'],
  power: ['5V', '3.3V', 'IOREF', 'VIN'],
  other: ['AREF', 'RESET'],
  builtinLedPin: '13',
  i2c: { sda: 'A4', scl: 'A5' },
  spi: { sck: '13', mosi: '11', miso: '12' },
};

const nano = {
  ...uno,
  name: 'Arduino Nano',
  fqbn: 'arduino:avr:nano',
  aliases: { '12.2': '12', '13.2': '13', '11.2': '11' },
  // A6/A7 are ADC-only inputs on the Nano.
  analogOnly: { A6: 6, A7: 7 },
  ground: ['GND.1', 'GND.2', 'GND.3'],
  power: ['5V', '5V.2', '3.3V', 'VIN'],
  other: ['AREF', 'RESET', 'RESET.2', 'RESET.3'],
};

// Arduino Mega 2560: digital pin -> port/bit, from the Arduino AVR core's
// variants/mega/pins_arduino.h (digital_pin_to_port_PGM / _bit_mask_PGM).
const MEGA_DIGITAL = [
  'E0', 'E1', 'E4', 'E5', 'G5', 'E3', 'H3', 'H4', 'H5', 'H6',           // 0-9
  'B4', 'B5', 'B6', 'B7', 'J1', 'J0', 'H1', 'H0', 'D3', 'D2',           // 10-19
  'D1', 'D0', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7',           // 20-29
  'C7', 'C6', 'C5', 'C4', 'C3', 'C2', 'C1', 'C0', 'D7', 'G2',           // 30-39
  'G1', 'G0', 'L7', 'L6', 'L5', 'L4', 'L3', 'L2', 'L1', 'L0',           // 40-49
  'B3', 'B2', 'B1', 'B0',                                               // 50-53
];

function megaPins() {
  const pins = {};
  MEGA_DIGITAL.forEach((pb, i) => { pins[String(i)] = { port: pb[0], bit: Number(pb[1]) }; });
  // A0-A7 = PF0-7 (ADC0-7), A8-A15 = PK0-7 (ADC8-15, not modelled: digital only).
  for (let i = 0; i <= 7; i++) pins[`A${i}`] = { port: 'F', bit: i, adc: i };
  for (let i = 8; i <= 15; i++) pins[`A${i}`] = { port: 'K', bit: i - 8 };
  return pins;
}

const mega = {
  name: 'Arduino Mega 2560',
  logicVolts: 5,
  fqbn: 'arduino:avr:mega',
  mcu: 'atmega2560',
  clockHz: 16_000_000,
  pins: megaPins(),
  // SDA/SCL next to AREF are the same pins as 20/21.
  aliases: { SDA: '20', SCL: '21' },
  analogOnly: {},
  ground: ['GND.1', 'GND.2', 'GND.3', 'GND.4', 'GND.5'],
  power: ['5V', '5V.1', '5V.2', '3.3V', 'IOREF', 'VIN'],
  other: ['AREF', 'RESET'],
  builtinLedPin: '13',
  i2c: { sda: '20', scl: '21' },
  spi: { sck: '52', mosi: '51', miso: '50' },
};

// Raspberry Pi Pico: GPn is the RP2040's GPIO n (Raspberry Pi Pico datasheet, pinout).
// GP25 drives the on-board LED and is not on the header; GP26-28 are ADC0-2.
// Ground pins are numbered in header order (pins 3, 8, 13, 18, 23, 28, 38); pin 33 is AGND.
function picoPins() {
  const pins = {};
  for (let i = 0; i <= 22; i++) pins[`GP${i}`] = { port: 'GPIO', bit: i };
  pins.GP25 = { port: 'GPIO', bit: 25 };
  for (let i = 26; i <= 28; i++) pins[`GP${i}`] = { port: 'GPIO', bit: i, adc: i - 26 };
  return pins;
}

const pico = {
  name: 'Raspberry Pi Pico',
  mcu: 'rp2040',
  language: 'micropython',
  clockHz: 125_000_000,
  logicVolts: 3.3,
  pins: picoPins(),
  aliases: {},
  analogOnly: {},
  ground: ['GND.1', 'GND.2', 'GND.3', 'GND.4', 'GND.5', 'GND.6', 'GND.7', 'AGND'],
  power: ['3V3', 'VBUS', 'VSYS'],
  // Supply voltages (other boards: every power pin is the 5 V logic supply).
  powerVolts: { '3V3': 3.3, VBUS: 5, VSYS: 5 },
  other: ['3V3_EN', 'RUN', 'ADC_VREF'],
  builtinLedPin: 'GP25',
  i2c: null,
  spi: null,
};

export const BOARDS = {
  'wokwi-arduino-uno': uno,
  'wokwi-arduino-nano': nano,
  'wokwi-arduino-mega': mega,
  'wokwi-pi-pico': pico,
};

// 'arduino' (C++ sketches, compiled) or 'micropython' (main.py, run by the MicroPython firmware).
export const boardLanguage = (def) => def?.language ?? 'arduino';
export function boardPinNames(def) {
  return [
    ...Object.keys(def.pins), ...Object.keys(def.aliases), ...Object.keys(def.analogOnly),
    ...def.ground, ...def.power, ...def.other,
  ];
}

// Resolve an alias ("A4.2") to its electrical pin ("A4").
export function canonicalPin(def, name) {
  return def.aliases[name] ?? name;
}
