// What the sandbox offers: the parts palette (by category), the properties
// each part can edit while the simulation is stopped, and the live controls
// shown when a sensor is clicked while it runs.

export const BOARD_TYPES = {
  uno: 'wokwi-arduino-uno',
  nano: 'wokwi-arduino-nano',
  mega: 'wokwi-arduino-mega',
  pico: 'wokwi-pi-pico',
};
export const BOARD_KEYS = Object.fromEntries(Object.entries(BOARD_TYPES).map(([k, v]) => [v, k]));
export const BOARD_IDS = { uno: 'uno', nano: 'nano', mega: 'mega', pico: 'pico' };

export const CATEGORIES = ['Boards', 'Basic', 'Input', 'Sensors', 'Displays', 'Lights', 'Motion & sound', 'Chips & modules'];

export const CATALOG = [
  // Boards: adding one replaces the board in the circuit (wires to pins it also has are kept).
  { category: 'Boards', type: 'wokwi-arduino-uno', label: 'Arduino Uno', prefix: 'uno', board: 'uno' },
  { category: 'Boards', type: 'wokwi-arduino-nano', label: 'Arduino Nano', prefix: 'nano', board: 'nano' },
  { category: 'Boards', type: 'wokwi-arduino-mega', label: 'Arduino Mega 2560', prefix: 'mega', board: 'mega' },
  { category: 'Boards', type: 'wokwi-pi-pico', label: 'Raspberry Pi Pico (MicroPython)', prefix: 'pico', board: 'pico', keywords: 'rp2040 python micropython' },

  { category: 'Basic', type: 'wokwi-led', label: 'LED', prefix: 'led', attrs: { color: 'red' }, keywords: 'light diode' },
  { category: 'Basic', type: 'wokwi-resistor', label: 'Resistor', prefix: 'r', attrs: { value: '220' }, keywords: 'ohm' },
  { category: 'Basic', type: 'wokwi-pushbutton', label: 'Pushbutton', prefix: 'btn', attrs: { color: 'green' }, keywords: 'button switch' },
  { category: 'Basic', type: 'wokwi-pushbutton-6mm', label: 'Pushbutton (6 mm)', prefix: 'btn', attrs: { color: 'red' }, keywords: 'button tactile' },
  { category: 'Basic', type: 'wokwi-buzzer', label: 'Buzzer', prefix: 'bz', attrs: { volume: '0.1' }, keywords: 'piezo sound tone' },

  { category: 'Input', type: 'wokwi-potentiometer', label: 'Potentiometer', prefix: 'pot', attrs: {}, keywords: 'knob analog variable resistor' },
  { category: 'Input', type: 'wokwi-slide-potentiometer', label: 'Slide potentiometer', prefix: 'pot', attrs: { travelLength: '30' }, keywords: 'fader analog' },
  { category: 'Input', type: 'wokwi-slide-switch', label: 'Slide switch', prefix: 'sw', attrs: {}, keywords: 'toggle spdt' },
  { category: 'Input', type: 'wokwi-dip-switch-8', label: 'DIP switch (8)', prefix: 'dip', attrs: {}, keywords: 'switches' },
  { category: 'Input', type: 'wokwi-analog-joystick', label: 'Analog joystick', prefix: 'joy', attrs: {}, keywords: 'thumbstick' },
  { category: 'Input', type: 'wokwi-ky-040', label: 'Rotary encoder (KY-040)', prefix: 'encoder', attrs: {}, keywords: 'knob' },
  { category: 'Input', type: 'wokwi-membrane-keypad', label: 'Keypad 4x4', prefix: 'keypad', attrs: {}, keywords: 'membrane keys' },

  { category: 'Sensors', type: 'wokwi-photoresistor-sensor', label: 'Light sensor (LDR)', prefix: 'ldr', attrs: {}, keywords: 'photoresistor lux' },
  { category: 'Sensors', type: 'wokwi-ntc-temperature-sensor', label: 'Temperature sensor (NTC)', prefix: 'ntc', attrs: {}, keywords: 'thermistor analog' },
  { category: 'Sensors', type: 'wokwi-dht22', label: 'Temperature & humidity (DHT22)', prefix: 'dht', attrs: {}, keywords: 'am2302 humidity' },
  { category: 'Sensors', type: 'wokwi-hc-sr04', label: 'Ultrasonic distance (HC-SR04)', prefix: 'sonar', attrs: {}, keywords: 'sonar range' },
  { category: 'Sensors', type: 'wokwi-pir-motion-sensor', label: 'PIR motion sensor', prefix: 'pir', attrs: {}, keywords: 'hc-sr501 movement' },
  { category: 'Sensors', type: 'wokwi-tilt-switch', label: 'Tilt switch', prefix: 'tilt', attrs: {}, keywords: 'ball' },

  { category: 'Displays', type: 'wokwi-lcd1602', label: 'LCD 16x2', prefix: 'lcd', attrs: {}, keywords: 'liquidcrystal character' },
  { category: 'Displays', type: 'wokwi-lcd1602', label: 'LCD 16x2 (I2C)', prefix: 'lcd', attrs: { pins: 'i2c' }, keywords: 'liquidcrystal_i2c pcf8574' },
  { category: 'Displays', type: 'wokwi-lcd2004', label: 'LCD 20x4', prefix: 'lcd', attrs: {}, keywords: 'liquidcrystal character' },
  { category: 'Displays', type: 'wokwi-lcd2004', label: 'LCD 20x4 (I2C)', prefix: 'lcd', attrs: { pins: 'i2c' }, keywords: 'liquidcrystal_i2c pcf8574' },
  { category: 'Displays', type: 'board-ssd1306', label: 'OLED 128x64 (SSD1306, I2C)', prefix: 'oled', attrs: {}, keywords: 'adafruit_ssd1306 u8glib' },
  { category: 'Displays', type: 'wokwi-7segment', label: '7-segment display', prefix: 'sevseg', attrs: { common: 'cathode' }, keywords: 'digit' },
  { category: 'Displays', type: 'wokwi-7segment', label: '7-segment, 4 digits', prefix: 'sevseg', attrs: { digits: '4', colon: '1', common: 'cathode' }, keywords: 'digit clock' },
  { category: 'Displays', type: 'wokwi-tm1637-7segment', label: 'TM1637 4-digit display', prefix: 'tm', attrs: { color: 'red' }, keywords: 'clock' },
  { category: 'Displays', type: 'wokwi-max7219-matrix', label: 'LED matrix 8x8 (MAX7219)', prefix: 'matrix', attrs: { chain: '1' }, keywords: 'dot matrix' },
  { category: 'Displays', type: 'board-ili9341-cap-touch', label: 'TFT 2.8" touch (ILI9341)', prefix: 'tft', attrs: {}, keywords: 'touchscreen ft6206 color' },

  { category: 'Lights', type: 'wokwi-rgb-led', label: 'RGB LED', prefix: 'rgb', attrs: { common: 'cathode' }, keywords: 'color' },
  { category: 'Lights', type: 'wokwi-led-bar-graph', label: 'LED bar graph', prefix: 'bar', attrs: { color: 'lime' }, keywords: 'level meter' },
  { category: 'Lights', type: 'wokwi-neopixel', label: 'NeoPixel (WS2812)', prefix: 'px', attrs: {}, keywords: 'rgb addressable' },
  { category: 'Lights', type: 'wokwi-led-ring', label: 'NeoPixel ring', prefix: 'ring', attrs: { pixels: '16' }, keywords: 'ws2812 rgb' },
  { category: 'Lights', type: 'wokwi-neopixel-matrix', label: 'NeoPixel matrix 8x8', prefix: 'neomatrix', attrs: { rows: '8', cols: '8' }, keywords: 'ws2812 rgb' },

  { category: 'Motion & sound', type: 'wokwi-servo', label: 'Servo motor', prefix: 'servo', attrs: {}, keywords: 'motor sg90' },
  { category: 'Motion & sound', type: 'wokwi-buzzer', label: 'Buzzer', prefix: 'bz', attrs: { volume: '0.1' }, keywords: 'piezo sound tone' },

  { category: 'Chips & modules', type: 'wokwi-74hc595', label: 'Shift register (74HC595)', prefix: 'sr', attrs: {}, keywords: 'shiftout' },
  { category: 'Chips & modules', type: 'wokwi-ds1307', label: 'Real-time clock (DS1307)', prefix: 'rtc', attrs: {}, keywords: 'rtclib time' },
  { category: 'Chips & modules', type: 'wokwi-microsd-card', label: 'microSD card', prefix: 'sd', attrs: {}, keywords: 'spi storage' },
];

// ---------------------------------------------------------------- properties

const COLORS = ['red', 'green', 'blue', 'yellow', 'orange', 'white', 'purple'];
const select = (name, label, options, fallback) => ({ name, label, kind: 'select', options, fallback });
const text = (name, label, fallback, hint) => ({ name, label, kind: 'text', fallback, hint });
const number = (name, label, fallback, min, max, step = 1) => ({ name, label, kind: 'number', fallback, min, max, step });

export const PROPS = {
  'wokwi-led': [select('color', 'Color', COLORS, 'red')],
  'wokwi-rgb-led': [select('common', 'Common pin', ['cathode', 'anode'], 'cathode')],
  'wokwi-resistor': [text('value', 'Resistance (Ω)', '1000', 'e.g. 220, 4.7k, 10k, 1M')],
  'wokwi-pushbutton': [select('color', 'Color', ['red', 'green', 'blue', 'yellow', 'white', 'black'], 'red'), text('key', 'Keyboard key', '', 'press this key to push it')],
  'wokwi-pushbutton-6mm': [select('color', 'Color', ['red', 'green', 'blue', 'yellow', 'white', 'black'], 'red'), text('key', 'Keyboard key', '', 'press this key to push it')],
  'wokwi-buzzer': [number('volume', 'Volume', '0.1', 0, 1, 0.05)],
  'wokwi-potentiometer': [number('value', 'Start position (0-1023)', '0', 0, 1023)],
  'wokwi-slide-potentiometer': [number('value', 'Start position (0-1023)', '0', 0, 1023), select('travelLength', 'Length (mm)', ['15', '30', '45', '60'], '30')],
  'wokwi-slide-switch': [select('value', 'Start position', ['0', '1'], '0')],
  'wokwi-photoresistor-sensor': [number('lux', 'Light (lux)', '500', 0.1, 100000, 0.1), number('threshold', 'DO threshold (V)', '2.5', 0, 5, 0.1)],
  'wokwi-ntc-temperature-sensor': [number('temperature', 'Temperature (°C)', '24', -40, 125, 0.1), number('beta', 'Beta', '3950', 1000, 6000)],
  'wokwi-dht22': [number('temperature', 'Temperature (°C)', '24', -40, 80, 0.1), number('humidity', 'Humidity (%)', '40', 0, 100, 0.1)],
  'wokwi-hc-sr04': [number('distance', 'Distance (cm)', '100', 2, 400)],
  'wokwi-pir-motion-sensor': [number('delayTime', 'Output time (s)', '5', 0.1, 300, 0.1)],
  'wokwi-lcd1602': [select('pins', 'Connection', ['full', 'i2c'], 'full'), select('i2cAddress', 'I2C address', ['0x27', '0x3F'], '0x27'), select('color', 'Text color', ['black', 'white', 'blue'], 'black'), select('background', 'Background', ['green', 'blue', 'yellow', 'white'], 'green')],
  'wokwi-lcd2004': [select('pins', 'Connection', ['full', 'i2c'], 'full'), select('i2cAddress', 'I2C address', ['0x27', '0x3F'], '0x27'), select('color', 'Text color', ['black', 'white', 'blue'], 'black'), select('background', 'Background', ['green', 'blue', 'yellow', 'white'], 'green')],
  'board-ssd1306': [select('i2cAddress', 'I2C address', ['0x3c', '0x3d'], '0x3c')],
  'wokwi-7segment': [select('common', 'Common pin', ['cathode', 'anode'], 'anode'), select('digits', 'Digits', ['1', '2', '3', '4'], '1'), select('colon', 'Colon', ['', '1'], ''), select('color', 'Color', ['red', 'green', 'blue', 'yellow', 'white'], 'red')],
  'wokwi-tm1637-7segment': [select('color', 'Color', ['red', 'green', 'blue', 'yellow', 'white'], 'red')],
  'wokwi-max7219-matrix': [select('chain', 'Matrices in a row', ['1', '2', '4', '8'], '1')],
  'wokwi-led-bar-graph': [select('color', 'Color', ['red', 'lime', 'blue', 'yellow', 'GYR', 'BCYR'], 'red')],
  'wokwi-led-ring': [select('pixels', 'LEDs', ['8', '12', '16', '24', '32'], '16')],
  'wokwi-neopixel-matrix': [select('rows', 'Rows', ['4', '8', '16'], '8'), select('cols', 'Columns', ['4', '8', '16', '32'], '8'), select('layout', 'Wiring', ['', 'serpentine'], '')],
};

export const WIRE_COLORS = ['green', 'blue', 'red', 'black', 'gold', 'orange', 'purple', 'white', 'gray', 'cyan'];

// ---------------------------------------------------------------- live controls

// Shown when the part is clicked while the simulation runs. A slider sends
// { type: event, value }; a button sends { type: event }. `attr` is the
// diagram attribute that gives the starting value.
export const CONTROLS = {
  'wokwi-photoresistor-sensor': [{ kind: 'slider', event: 'value', attr: 'lux', label: 'Light', unit: 'lux', min: 0.1, max: 100000, log: true, fallback: 500 }],
  'wokwi-ntc-temperature-sensor': [{ kind: 'slider', event: 'value', attr: 'temperature', label: 'Temperature', unit: '°C', min: -40, max: 125, step: 0.1, fallback: 24 }],
  'wokwi-dht22': [
    { kind: 'slider', event: 'temperature', attr: 'temperature', label: 'Temperature', unit: '°C', min: -40, max: 80, step: 0.1, fallback: 24 },
    { kind: 'slider', event: 'humidity', attr: 'humidity', label: 'Humidity', unit: '%', min: 0, max: 100, step: 0.1, fallback: 40 },
  ],
  'wokwi-hc-sr04': [{ kind: 'slider', event: 'value', attr: 'distance', label: 'Distance', unit: 'cm', min: 2, max: 400, step: 1, fallback: 100 }],
  'wokwi-pir-motion-sensor': [{ kind: 'button', event: 'motion', label: 'Simulate motion' }],
  'wokwi-tilt-switch': [{ kind: 'button', event: 'toggle', label: 'Tilt / untilt' }],
};

// ---------------------------------------------------------------- new projects

// The first program of a new project: an Arduino sketch, or main.py for MicroPython boards.
export function newSketch(language = 'arduino') {
  if (language === 'micropython') {
    return `# MicroPython on the Raspberry Pi Pico: this program runs when you press Run.
from machine import Pin
import time

led = Pin(25, Pin.OUT)   # the LED on the Pico itself

print("Hello from the REL Simulator!")
while True:
    led.toggle()
    time.sleep(0.5)
`;
  }
  return `void setup() {
  // put your setup code here, to run once:
  Serial.begin(9600);
  Serial.println("Hello from the REL Simulator!");
}

void loop() {
  // put your main code here, to run repeatedly:

}
`;
}

export function newDiagram(board) {
  return { version: 1, editor: 'rel-simulator', parts: [{ type: BOARD_TYPES[board], id: BOARD_IDS[board], top: 0, left: 0, attrs: {} }], connections: [] };
}
