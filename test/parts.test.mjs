// Open-world parts: each test compiles a small sketch with arduino-cli, wires
// the part to an Uno and checks what the sketch reads or drives, the same way
// a person would build it in the sandbox.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileSketch } from '../backend/server/compile.mjs';
import { Simulation } from '../frontend/src/sim/simulation.mjs';
import { workDir, runUntil } from './helpers.mjs';

const UNO = { type: 'wokwi-arduino-uno', id: 'uno', top: 0, left: 0, attrs: {} };

async function boot(t, sketch, parts, connections) {
  const result = await compileSketch(sketch, { workDir });
  assert.ok(result.ok, result.log);
  t.diagnostic(`compiled in ${result.ms} ms`);
  let serial = '';
  const diagram = { version: 1, parts: [UNO, ...parts], connections };
  const sim = new Simulation({ hex: result.hex, diagram, onSerial: (c) => { serial += c; } });
  assert.deepEqual(sim.warnings, [], 'diagram should have no warnings');
  return { sim, serial: () => serial, lines: () => serial.split('\n').filter((l) => l.endsWith('\r')).map((l) => l.trim()) };
}

// Wait for a new serial line after now and return it.
function nextLine(run, maxMs = 2000) {
  const before = run.lines().length;
  runUntil(run.sim, () => run.lines().length > before + 1, maxMs, 'a serial line');
  return run.lines().at(-1);
}

const part = (type, id, attrs = {}) => ({ type, id, top: 0, left: 0, attrs });
const power = (id, vcc = 'VCC', gnd = 'GND') => [[`${id}:${vcc}`, 'uno:5V'], [`${id}:${gnd}`, 'uno:GND.1']];

test('potentiometers and joystick drive analogRead(); joystick button reads LOW', async (t) => {
  const run = await boot(t, `
    void setup() { Serial.begin(115200); pinMode(2, INPUT_PULLUP); }
    void loop() {
      Serial.print(analogRead(A0)); Serial.print(' ');
      Serial.print(analogRead(A1)); Serial.print(' ');
      Serial.print(analogRead(A2)); Serial.print(' ');
      Serial.print(analogRead(A3)); Serial.print(' ');
      Serial.println(digitalRead(2));
      delay(20);
    }`, [
    part('wokwi-potentiometer', 'pot1', { value: '0' }),
    part('wokwi-slide-potentiometer', 'pot2', { value: '1023' }),
    part('wokwi-analog-joystick', 'joy1'),
  ], [
    ...power('pot1'), ['pot1:SIG', 'uno:A0'],
    ...power('pot2'), ['pot2:SIG', 'uno:A1'],
    ...power('joy1'), ['joy1:HORZ', 'uno:A2'], ['joy1:VERT', 'uno:A3'], ['joy1:SEL', 'uno:2'],
  ]);
  const read = () => nextLine(run).split(' ').map(Number);
  assert.deepEqual(read(), [0, 1023, 512, 512, 1]);
  run.sim.input('pot1', { type: 'value', value: 512 });
  run.sim.input('pot2', { type: 'value', value: 256 });
  run.sim.input('joy1', { type: 'move', x: 1, y: -1 });         // fully left and down
  run.sim.input('joy1', { type: 'press' });
  nextLine(run);
  const [a0, a1, horz, vert, sel] = read();
  assert.ok(Math.abs(a0 - 512) <= 1, `A0 ${a0}`);
  assert.ok(Math.abs(a1 - 256) <= 1, `A1 ${a1}`);
  assert.equal(horz, 1023);
  assert.equal(vert, 0);
  assert.equal(sel, 0);
});

test('resistor divider, an unpowered potentiometer and one wired the other way round', async (t) => {
  const run = await boot(t, `
    void setup() { Serial.begin(115200); }
    void loop() {
      Serial.print(analogRead(A0)); Serial.print(' '); Serial.print(analogRead(A1)); Serial.print(' ');
      Serial.println(analogRead(A2));
      delay(20);
    }`, [
    part('wokwi-resistor', 'r1', { value: '10k' }),
    part('wokwi-resistor', 'r2', { value: '4.7k' }),
    part('wokwi-potentiometer', 'pot1', { value: '1023' }),
    part('wokwi-potentiometer', 'pot2', { value: '256' }),
  ], [
    ['r1:1', 'uno:5V'], ['r1:2', 'uno:A0'], ['r2:1', 'uno:A0'], ['r2:2', 'uno:GND.1'],
    ['pot1:SIG', 'uno:A1'], ['pot1:GND', 'uno:GND.1'],          // VCC not connected
    ...power('pot2', 'GND', 'VCC'), ['pot2:SIG', 'uno:A2'],     // VCC on GND, GND on 5V
  ]);
  const [divider, floating, reversed] = nextLine(run).split(' ').map(Number);
  // 5 V x 4.7k / 14.7k = 1.599 V -> 327
  assert.ok(Math.abs(divider - 327) <= 1, `divider read ${divider}`);
  assert.ok(floating !== 1023, 'an unpowered potentiometer does not drive its wiper');
  // Like a real one, it works the other way round: 256/1023 from the 5 V end.
  assert.ok(Math.abs(reversed - (1023 - 256)) <= 1, `reversed potentiometer read ${reversed}`);
});

test('photoresistor and NTC modules: Wokwi formulas give back lux and °C', async (t) => {
  const run = await boot(t, `
    const float GAMMA = 0.7, RL10 = 50, BETA = 3950;
    void setup() { Serial.begin(115200); pinMode(2, INPUT); }
    void loop() {
      int a = analogRead(A0);
      float voltage = a / 1024. * 5;
      float resistance = 2000 * voltage / (1 - voltage / 5);
      float lux = pow(RL10 * 1e3 * pow(10, GAMMA) / resistance, (1 / GAMMA));
      int t = analogRead(A1);
      float celsius = 1 / (log(1 / (1023. / t - 1)) / BETA + 1.0 / 298.15) - 273.15;
      Serial.print(lux); Serial.print(' '); Serial.print(celsius); Serial.print(' '); Serial.println(digitalRead(2));
      delay(20);
    }`, [
    part('wokwi-photoresistor-sensor', 'ldr1'),
    part('wokwi-ntc-temperature-sensor', 'ntc1'),
  ], [
    ...power('ldr1'), ['ldr1:AO', 'uno:A0'], ['ldr1:DO', 'uno:2'],
    ...power('ntc1'), ['ntc1:OUT', 'uno:A1'],
  ]);
  let [lux, celsius, dark] = nextLine(run).split(' ').map(Number);
  assert.ok(Math.abs(lux - 500) / 500 < 0.03, `lux ${lux}`);
  assert.ok(Math.abs(celsius - 24) < 0.3, `celsius ${celsius}`);
  assert.equal(dark, 0, 'DO is low in a lit room');
  run.sim.input('ldr1', { type: 'value', value: 5 });
  run.sim.input('ntc1', { type: 'value', value: 60 });
  nextLine(run);
  [lux, celsius, dark] = nextLine(run).split(' ').map(Number);
  assert.ok(Math.abs(lux - 5) / 5 < 0.05, `lux ${lux}`);
  assert.ok(Math.abs(celsius - 60) < 0.5, `celsius ${celsius}`);
  assert.equal(dark, 1, 'DO goes high in the dark');
});

test('HC-SR04 echo pulse gives the set distance', async (t) => {
  const run = await boot(t, `
    void setup() { Serial.begin(115200); pinMode(3, OUTPUT); pinMode(4, INPUT); }
    void loop() {
      digitalWrite(3, HIGH); delayMicroseconds(10); digitalWrite(3, LOW);
      unsigned long us = pulseIn(4, HIGH, 30000UL);
      Serial.println(us / 58.0);
      delay(30);
    }`, [part('wokwi-hc-sr04', 'sonar', { distance: '100' })], [
    ...power('sonar'), ['sonar:TRIG', 'uno:3'], ['sonar:ECHO', 'uno:4'],
  ]);
  assert.ok(Math.abs(Number(nextLine(run)) - 100) < 1.5);
  run.sim.input('sonar', { type: 'value', value: 25 });
  nextLine(run);
  assert.ok(Math.abs(Number(nextLine(run)) - 25) < 1);
});

test('DHT22 answers the Adafruit DHT library', async (t) => {
  const run = await boot(t, `
    #include <DHT.h>
    DHT dht(2, DHT22);
    void setup() { Serial.begin(115200); dht.begin(); }
    void loop() {
      delay(2100);
      Serial.print(dht.readTemperature()); Serial.print(' '); Serial.println(dht.readHumidity());
    }`, [part('wokwi-dht22', 'dht1', { temperature: '24', humidity: '40' })], [
    ...power('dht1'), ['dht1:SDA', 'uno:2'],
  ]);
  assert.deepEqual(nextLine(run, 5000).split(' ').map(Number), [24, 40]);
  run.sim.input('dht1', { type: 'temperature', value: -7.5 });
  run.sim.input('dht1', { type: 'humidity', value: 82.3 });
  assert.deepEqual(nextLine(run, 5000).split(' ').map(Number), [-7.5, 82.3]);
});

test('LCD 16x2 on I2C (LiquidCrystal_I2C) and LCD 20x4 in parallel mode', async (t) => {
  const run = await boot(t, `
    #include <Wire.h>
    #include <LiquidCrystal_I2C.h>
    #include <LiquidCrystal.h>
    LiquidCrystal_I2C lcd(0x27, 16, 2);
    LiquidCrystal big(12, 11, 10, 9, 8, 7);
    void setup() {
      lcd.init(); lcd.backlight();
      lcd.setCursor(2, 1); lcd.print("Hello, I2C!");
      big.begin(20, 4);
      big.setCursor(0, 2); big.print("Third row");
      big.setCursor(16, 3); big.print("Four");
    }
    void loop() {}`, [
    part('wokwi-lcd1602', 'lcd1', { pins: 'i2c' }),
    part('wokwi-lcd2004', 'lcd2'),
  ], [
    ['lcd1:GND', 'uno:GND.1'], ['lcd1:VCC', 'uno:5V'], ['lcd1:SDA', 'uno:A4'], ['lcd1:SCL', 'uno:A5'],
    ['lcd2:RS', 'uno:12'], ['lcd2:E', 'uno:11'], ['lcd2:D4', 'uno:10'], ['lcd2:D5', 'uno:9'],
    ['lcd2:D6', 'uno:8'], ['lcd2:D7', 'uno:7'], ['lcd2:RW', 'uno:GND.1'], ['lcd2:VSS', 'uno:GND.1'], ['lcd2:VDD', 'uno:5V'],
  ]);
  run.sim.runFor(1500);
  assert.deepEqual(run.sim.part('lcd1').text(), ['                ', '  Hello, I2C!   ']);
  assert.ok(run.sim.part('lcd1').state().backlight);
  assert.deepEqual(run.sim.part('lcd2').text(), [' '.repeat(20), ' '.repeat(20), `Third row${' '.repeat(11)}`, `${' '.repeat(16)}Four`]);
});

test('NeoPixel ring decodes Adafruit_NeoPixel data and passes the rest down the chain', async (t) => {
  const run = await boot(t, `
    #include <Adafruit_NeoPixel.h>
    Adafruit_NeoPixel strip(5, 6, NEO_GRB + NEO_KHZ800);
    void setup() {
      strip.begin();
      strip.setPixelColor(0, 255, 0, 0);
      strip.setPixelColor(1, 0, 255, 0);
      strip.setPixelColor(2, 0, 0, 255);
      strip.setPixelColor(3, 10, 20, 30);
      strip.setPixelColor(4, 255, 255, 255);
      strip.show();
    }
    void loop() {}`, [
    part('wokwi-led-ring', 'ring1', { pixels: '4' }),
    part('wokwi-neopixel', 'px1'),
  ], [
    ...power('ring1'), ['ring1:DIN', 'uno:6'], ['ring1:DOUT', 'px1:DIN'],
    ['px1:VDD', 'uno:5V'], ['px1:VSS', 'uno:GND.1'],
  ]);
  run.sim.runFor(50);
  const ring = run.sim.part('ring1').state();
  assert.ok(ring.powered);
  assert.deepEqual([...ring.pixels], [255, 0, 0, 0, 255, 0, 0, 0, 255, 10, 20, 30]);
  assert.deepEqual([...run.sim.part('px1').state().pixels], [255, 255, 255]);
});

test('RGB LED PWM, LED bar graph, switches, PIR and tilt switch', async (t) => {
  const run = await boot(t, `
    void setup() {
      Serial.begin(115200);
      analogWrite(9, 255); analogWrite(10, 64); analogWrite(11, 0);
      for (int p = 2; p <= 4; p++) pinMode(p, OUTPUT);
      digitalWrite(2, HIGH); digitalWrite(3, LOW); digitalWrite(4, HIGH);
      pinMode(5, INPUT_PULLUP); pinMode(6, INPUT_PULLUP); pinMode(7, INPUT); pinMode(8, INPUT);
    }
    void loop() {
      Serial.print(digitalRead(5)); Serial.print(digitalRead(6));
      Serial.print(digitalRead(7)); Serial.println(digitalRead(8));
      delay(20);
    }`, [
    part('wokwi-rgb-led', 'rgb1'),
    part('wokwi-led-bar-graph', 'bar1'),
    part('wokwi-slide-switch', 'sw1'),
    part('wokwi-dip-switch-8', 'dip1'),
    part('wokwi-pir-motion-sensor', 'pir1', { delayTime: '1' }),
    part('wokwi-tilt-switch', 'tilt1'),
  ], [
    ['rgb1:R', 'uno:9'], ['rgb1:G', 'uno:10'], ['rgb1:B', 'uno:11'], ['rgb1:COM', 'uno:GND.1'],
    ['bar1:A1', 'uno:2'], ['bar1:A2', 'uno:3'], ['bar1:A3', 'uno:4'],
    ['bar1:C1', 'uno:GND.1'], ['bar1:C2', 'uno:GND.1'], ['bar1:C3', 'uno:GND.1'],
    ['sw1:2', 'uno:5'], ['sw1:1', 'uno:GND.1'],
    ['dip1:1a', 'uno:6'], ['dip1:1b', 'uno:GND.1'],
    ...power('pir1'), ['pir1:OUT', 'uno:7'],
    ...power('tilt1'), ['tilt1:OUT', 'uno:8'],
  ]);
  assert.equal(nextLine(run), '0100', 'switch on the left (to GND), DIP off, no motion, upright');
  const rgb = run.sim.partStates(40).rgb1;
  assert.equal(rgb.r, 1);
  assert.ok(rgb.g > 0.2 && rgb.g < 0.35, `green duty ${rgb.g}`);
  assert.equal(rgb.b, 0);
  assert.deepEqual(run.sim.partStates(40).bar1.values, [1, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
  run.sim.input('sw1', { type: 'value', value: 1 });
  run.sim.input('dip1', { type: 'toggle', index: 0 });
  run.sim.input('pir1', { type: 'motion' });
  run.sim.input('tilt1', { type: 'toggle' });
  nextLine(run);
  assert.equal(nextLine(run), '1011');
  run.sim.runFor(1100);
  assert.equal(nextLine(run).slice(2, 3), '0', 'PIR output drops after its delay time');
});
