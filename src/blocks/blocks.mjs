// Arduino blocks for the drag-and-drop editor (Blockly). Shared by the browser
// and the Node tests: call defineArduinoBlocks(Blockly) once with the Blockly
// module, then use toolbox() and the generator from ./generator.mjs.

// Category colours, also used for the toolbox buttons.
export const COLOURS = {
  arduino: '#00979C',
  pins: '#4C6CFF',
  control: '#FFAB19',
  operators: '#59C059',
  text: '#29B8D6',
  variables: '#FF6B3D',
  functions: '#9C6ADE',
  terminal: '#5A6B7A',
  sound: '#D65CD6',
  servo: '#A9744F',
  lcd: '#2E7D5B',
  neopixel: '#E0457B',
  sensors: '#C49A00',
};

// Pins offered in the pin drop-downs, per board.
const range = (from, to, prefix = '') => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);
export const BOARD_PINS = {
  uno: { digital: [...range(0, 13), ...range(0, 5, 'A')], analog: range(0, 5, 'A'), pwm: ['3', '5', '6', '9', '10', '11'] },
  nano: { digital: [...range(0, 13), ...range(0, 5, 'A')], analog: range(0, 7, 'A'), pwm: ['3', '5', '6', '9', '10', '11'] },
  // The simulator doesn't model the Mega's ADC channels 8-15 yet, so A8-A15 are offered as digital pins only.
  mega: { digital: [...range(0, 53), ...range(0, 15, 'A')], analog: range(0, 7, 'A'), pwm: [...range(2, 13), '44', '45', '46'] },
};
const PIN_VALUE = /^A?\d{1,2}$/;

let board = 'uno';
export function setBlocksBoard(key) {
  if (BOARD_PINS[key]) board = key;
}

function pinOptions(kind, current) {
  const pins = BOARD_PINS[board][kind] ?? BOARD_PINS[board].digital;
  const options = pins.map((p) => [p, p]);
  // A pin the board doesn't list (e.g. after switching from a Mega) stays selectable.
  if (current && PIN_VALUE.test(current) && !pins.includes(current)) options.push([current, current]);
  return options;
}

const NOTES = [
  ['C4', '262'], ['D4', '294'], ['E4', '330'], ['F4', '349'], ['G4', '392'], ['A4', '440'], ['B4', '494'],
  ['C5', '523'], ['D5', '587'], ['E5', '659'], ['F5', '698'], ['G5', '784'], ['A5', '880'], ['B5', '988'], ['C6', '1047'],
];

export const COLOUR_PRESETS = [
  ['red', '255,0,0', '#ff0000'], ['orange', '255,100,0', '#ff6400'], ['yellow', '255,200,0', '#ffc800'],
  ['green', '0,255,0', '#00ff00'], ['cyan', '0,255,255', '#00ffff'], ['blue', '0,0,255', '#0000ff'],
  ['purple', '160,0,255', '#a000ff'], ['pink', '255,0,120', '#ff0078'], ['white', '255,255,255', '#ffffff'], ['off', '0,0,0', '#000000'],
];
const swatch = (css) => `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><rect x="1" y="1" width="20" height="20" rx="4" fill="${css}" stroke="#ffffff" stroke-width="2"/></svg>`)}`;

const pin = (name, kind, value) => ({ type: 'field_pin', name, kind, value });
const num = (name) => ({ type: 'input_value', name, check: 'Number' });
const any = (name) => ({ type: 'input_value', name });
const dropdown = (name, options) => ({ type: 'field_dropdown', name, options });
const statement = { previousStatement: null, nextStatement: null };

const DEFINITIONS = [
  // ---- Arduino
  {
    type: 'arduino_program', style: 'arduino_hat',
    message0: 'when Arduino starts', message1: '%1', args1: [{ type: 'input_statement', name: 'SETUP' }],
    message2: 'repeat forever', message3: '%1', args3: [{ type: 'input_statement', name: 'LOOP' }],
    tooltip: 'The blocks under "when Arduino starts" run once (setup). The blocks under "repeat forever" then run again and again (loop).',
  },
  { type: 'arduino_wait_ms', style: 'arduino_blocks', message0: 'wait %1 milliseconds', args0: [num('MS')], inputsInline: true, ...statement, tooltip: '1000 milliseconds = 1 second.' },
  { type: 'arduino_wait_s', style: 'arduino_blocks', message0: 'wait %1 seconds', args0: [num('S')], inputsInline: true, ...statement },
  { type: 'arduino_millis', style: 'arduino_blocks', message0: 'milliseconds since start', output: 'Number', tooltip: 'Time since the Arduino started, in milliseconds.' },

  // ---- Pins
  {
    type: 'pin_digital_write', style: 'pin_blocks', message0: 'set digital pin %1 to %2',
    args0: [pin('PIN', 'digital', '13'), dropdown('STATE', [['HIGH (on)', 'HIGH'], ['LOW (off)', 'LOW']])], ...statement,
    tooltip: 'Turns the pin on (5 V) or off (0 V). Pin 13 is also the board\'s "L" LED.',
  },
  { type: 'pin_digital_read', style: 'pin_blocks', message0: 'digital pin %1 is HIGH', args0: [pin('PIN', 'digital', '2')], output: 'Boolean', tooltip: 'True when the pin reads 5 V.' },
  {
    type: 'pin_button', style: 'pin_blocks', message0: 'button on pin %1 is pressed', args0: [pin('PIN', 'digital', '2')], output: 'Boolean',
    tooltip: 'True while a pushbutton wired between this pin and GND is held down (uses the pin\'s pull-up).',
  },
  { type: 'pin_analog_read', style: 'pin_blocks', message0: 'read analog pin %1', args0: [pin('PIN', 'analog', 'A0')], output: 'Number', tooltip: '0 (0 V) to 1023 (5 V): potentiometers, light and temperature sensors.' },
  {
    type: 'pin_analog_write', style: 'pin_blocks', message0: 'set PWM pin %1 to %2', args0: [pin('PIN', 'pwm', '9'), num('VALUE')], inputsInline: true, ...statement,
    tooltip: 'Dims an LED or slows a motor: 0 = off … 255 = fully on. Only the pins marked ~ can do this.',
  },
  {
    type: 'pin_mode', style: 'pin_blocks', message0: 'set pin %1 as %2',
    args0: [pin('PIN', 'digital', '2'), dropdown('MODE', [['input', 'INPUT'], ['input with pull-up', 'INPUT_PULLUP'], ['output', 'OUTPUT']])], ...statement,
    tooltip: 'Usually not needed: the other pin blocks set the pin up themselves.',
  },

  // ---- Control (plus Blockly's own if / repeat / while / count blocks)
  { type: 'control_wait_until', style: 'loop_blocks', message0: 'wait until %1', args0: [{ type: 'input_value', name: 'COND', check: 'Boolean' }], ...statement },

  // ---- Operators
  {
    type: 'math_map', style: 'math_blocks', message0: 'map %1 from %2 – %3 to %4 – %5',
    args0: [num('VALUE'), num('FROM_LOW'), num('FROM_HIGH'), num('TO_LOW'), num('TO_HIGH')], inputsInline: true, output: 'Number',
    tooltip: 'Scales a number from one range to another, e.g. 0–1023 from a knob to 0–255 for a PWM pin.',
  },

  // ---- Terminal (serial monitor)
  {
    type: 'serial_print', style: 'serial_blocks', message0: 'print %1 %2',
    args0: [any('TEXT'), dropdown('MODE', [['on its own line', 'LN'], ['without a line break', 'SAME']])], inputsInline: true, ...statement,
    tooltip: 'Shows text or a number in the terminal (Serial Monitor).',
  },
  { type: 'serial_available', style: 'serial_blocks', message0: 'terminal has new input', output: 'Boolean', tooltip: 'True when something was typed in the terminal and not read yet.' },
  { type: 'serial_read_text', style: 'serial_blocks', message0: 'line typed in terminal', output: 'String' },
  { type: 'serial_read_number', style: 'serial_blocks', message0: 'number typed in terminal', output: 'Number' },

  // ---- Sound
  {
    type: 'sound_tone_for', style: 'sound_blocks', message0: 'play %1 Hz on pin %2 for %3 ms',
    args0: [num('FREQ'), pin('PIN', 'digital', '8'), num('MS')], inputsInline: true, ...statement, tooltip: 'Plays a note on a buzzer and waits until it is over.',
  },
  { type: 'sound_tone', style: 'sound_blocks', message0: 'start playing %1 Hz on pin %2', args0: [num('FREQ'), pin('PIN', 'digital', '8')], inputsInline: true, ...statement },
  { type: 'sound_stop', style: 'sound_blocks', message0: 'stop sound on pin %1', args0: [pin('PIN', 'digital', '8')], ...statement },
  { type: 'sound_note', style: 'sound_blocks', message0: 'note %1', args0: [dropdown('NOTE', NOTES)], output: 'Number', tooltip: 'The frequency of a musical note, in Hz.' },

  // ---- Servo
  {
    type: 'servo_write', style: 'servo_blocks', message0: 'turn servo on pin %1 to %2 degrees', args0: [pin('PIN', 'digital', '9'), num('ANGLE')], inputsInline: true, ...statement,
    tooltip: '0 to 180 degrees.',
  },

  // ---- LCD with I2C backpack
  {
    type: 'lcd_setup', style: 'lcd_blocks', message0: 'LCD (I2C) at address %1 size %2',
    args0: [dropdown('ADDR', [['0x27', '0x27'], ['0x3F', '0x3F']]), dropdown('SIZE', [['16 × 2', '16x2'], ['20 × 4', '20x4']])], ...statement,
    tooltip: 'Optional: the LCD blocks use an I2C LCD at 0x27, 16 × 2 unless this block says otherwise. Wire SDA and SCL to the board\'s I2C pins.',
  },
  {
    type: 'lcd_print', style: 'lcd_blocks', message0: 'LCD print %1 at column %2 row %3', args0: [any('TEXT'), num('COL'), num('ROW')], inputsInline: true, ...statement,
    tooltip: 'Columns and rows start at 0.',
  },
  { type: 'lcd_clear', style: 'lcd_blocks', message0: 'clear LCD', ...statement },

  // ---- NeoPixels (WS2812)
  {
    type: 'neopixel_setup', style: 'neopixel_blocks', message0: 'NeoPixels on pin %1 with %2 LEDs',
    args0: [pin('PIN', 'digital', '6'), { type: 'field_number', name: 'COUNT', value: 16, min: 1, max: 256, precision: 1 }], ...statement,
    tooltip: 'Optional: without it the NeoPixel blocks use 16 LEDs on pin 6.',
  },
  { type: 'neopixel_set', style: 'neopixel_blocks', message0: 'set LED %1 to %2', args0: [num('INDEX'), { type: 'input_value', name: 'COLOUR', check: 'Colour' }], inputsInline: true, ...statement, tooltip: 'LEDs are numbered from 0. Use "show LEDs" to light them.' },
  { type: 'neopixel_fill', style: 'neopixel_blocks', message0: 'set all LEDs to %1', args0: [{ type: 'input_value', name: 'COLOUR', check: 'Colour' }], inputsInline: true, ...statement },
  { type: 'neopixel_show', style: 'neopixel_blocks', message0: 'show LEDs', ...statement, tooltip: 'Sends the colours to the LEDs.' },
  { type: 'neopixel_clear', style: 'neopixel_blocks', message0: 'turn all LEDs off', ...statement },
  { type: 'neopixel_brightness', style: 'neopixel_blocks', message0: 'set LED brightness to %1', args0: [num('VALUE')], inputsInline: true, ...statement, tooltip: '0 to 255.' },
  {
    type: 'colour_pick', style: 'neopixel_blocks', message0: '%1',
    args0: [dropdown('COLOUR', COLOUR_PRESETS.map(([alt, value, css]) => [{ src: swatch(css), width: 22, height: 22, alt }, value]))], output: 'Colour',
  },
  { type: 'colour_rgb', style: 'neopixel_blocks', message0: 'red %1 green %2 blue %3', args0: [num('R'), num('G'), num('B')], inputsInline: true, output: 'Colour', tooltip: 'Each 0 to 255.' },

  // ---- Sensors
  {
    type: 'sensor_dht', style: 'sensor_blocks', message0: 'DHT22 on pin %1 %2',
    args0: [pin('PIN', 'digital', '2'), dropdown('WHAT', [['temperature (°C)', 'T'], ['humidity (%)', 'H']])], output: 'Number',
  },
  {
    type: 'sensor_distance', style: 'sensor_blocks', message0: 'distance (cm) from HC-SR04 trig %1 echo %2',
    args0: [pin('TRIG', 'digital', '3'), pin('ECHO', 'digital', '4')], output: 'Number',
  },
];

// Blockly's own blocks used here, re-coloured to the category they sit in.
const BUILTIN_STYLE = { controls_if: 'loop_blocks', controls_ifelse: 'loop_blocks' };

let defined = false;
export function defineArduinoBlocks(Blockly) {
  if (defined) return;
  defined = true;

  // Drop-down of the board's pins; keeps any saved pin value, even one the board lacks.
  class FieldPin extends Blockly.FieldDropdown {
    constructor(kind = 'digital', value) {
      super(function pinMenu() { return pinOptions(kind, this?.value_); });
      this.pinKind = kind;
      if (value) this.setValue(String(value));
    }

    static fromJson(options) {
      return new FieldPin(options.kind, options.value);
    }

    doClassValidation_(value) {
      return typeof value === 'string' && PIN_VALUE.test(value) ? value : null;
    }

    getOptions(useCache) {
      return this.pinKind ? pinOptions(this.pinKind, this.value_) : super.getOptions(useCache);
    }
  }
  Blockly.fieldRegistry.register('field_pin', FieldPin);
  Blockly.common.defineBlocksWithJsonArray(DEFINITIONS);

  for (const [type, style] of Object.entries(BUILTIN_STYLE)) {
    const def = Blockly.Blocks[type];
    if (!def) continue;
    const init = def.init;
    def.init = function initWithStyle() {
      init.call(this);
      this.setStyle(style);
    };
  }
}

// Blockly theme: block colours per category.
export function blockStyles() {
  const s = (colourPrimary, extra = {}) => ({ colourPrimary, ...extra });
  return {
    arduino_hat: s(COLOURS.arduino, { hat: 'cap' }),
    arduino_blocks: s(COLOURS.arduino),
    pin_blocks: s(COLOURS.pins),
    loop_blocks: s(COLOURS.control),
    logic_blocks: s(COLOURS.operators),
    math_blocks: s(COLOURS.operators),
    text_blocks: s(COLOURS.text),
    variable_blocks: s(COLOURS.variables),
    variable_dynamic_blocks: s(COLOURS.variables),
    procedure_blocks: s(COLOURS.functions),
    serial_blocks: s(COLOURS.terminal),
    sound_blocks: s(COLOURS.sound),
    servo_blocks: s(COLOURS.servo),
    lcd_blocks: s(COLOURS.lcd),
    neopixel_blocks: s(COLOURS.neopixel),
    sensor_blocks: s(COLOURS.sensors),
  };
}

// ---- toolbox (the categories on the left)

const numberShadow = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } });
const textShadow = (t) => ({ shadow: { type: 'text', fields: { TEXT: t } } });
const block = (type, inputs, extra = {}) => ({ kind: 'block', type, ...(inputs ? { inputs } : {}), ...extra });

const CATEGORY_ICONS = {
  arduino: '∞', pins: '⏻', control: '⟳', operators: '±', text: 'A', variables: 'x', functions: 'ƒ',
  terminal: '>_', sound: '♪', servo: '⚙', lcd: '▤', neopixel: '✺', sensors: '◉',
};

function category(name, key, contents) {
  return {
    kind: 'category', name, colour: COLOURS[key], toolboxitemid: key,
    cssconfig: {
      container: `blocklyToolboxCategoryContainer rel-cat rel-cat-${key}`,
      icon: 'blocklyToolboxCategoryIcon rel-cat-icon',
    },
    ...(Array.isArray(contents) ? { contents } : { custom: contents }),
  };
}

export function categoryIcon(key) {
  return CATEGORY_ICONS[key] ?? '';
}

export function toolbox() {
  return {
    kind: 'categoryToolbox',
    contents: [
      category('Arduino', 'arduino', [
        block('arduino_program'),
        block('arduino_wait_ms', { MS: numberShadow(1000) }),
        block('arduino_wait_s', { S: numberShadow(1) }),
        block('arduino_millis'),
      ]),
      category('Pins', 'pins', [
        block('pin_digital_write'),
        block('pin_button'),
        block('pin_digital_read'),
        block('pin_analog_read'),
        block('pin_analog_write', { VALUE: numberShadow(128) }),
        block('pin_mode'),
      ]),
      category('Control', 'control', [
        block('controls_if'),
        block('controls_if', undefined, { extraState: { hasElse: true } }),
        block('controls_repeat_ext', { TIMES: numberShadow(10) }),
        block('controls_whileUntil'),
        block('controls_for', { FROM: numberShadow(1), TO: numberShadow(10), BY: numberShadow(1) }),
        block('control_wait_until'),
        block('controls_flow_statements'),
      ]),
      category('Operators', 'operators', [
        block('math_number'),
        block('math_arithmetic', { A: numberShadow(1), B: numberShadow(1) }),
        block('logic_compare', { B: numberShadow(0) }),
        block('logic_operation'),
        block('logic_negate'),
        block('logic_boolean'),
        block('math_random_int', { FROM: numberShadow(1), TO: numberShadow(6) }),
        block('math_modulo', { DIVIDEND: numberShadow(10), DIVISOR: numberShadow(3) }),
        block('math_round', { NUM: numberShadow(3.1) }),
        block('math_single', { NUM: numberShadow(9) }),
        block('math_constrain', { VALUE: numberShadow(50), LOW: numberShadow(0), HIGH: numberShadow(100) }),
        block('math_map', {
          VALUE: { block: { type: 'pin_analog_read' } },
          FROM_LOW: numberShadow(0), FROM_HIGH: numberShadow(1023), TO_LOW: numberShadow(0), TO_HIGH: numberShadow(255),
        }),
      ]),
      category('Text', 'text', [
        block('text'),
        block('text_join'),
        block('text_length', { VALUE: textShadow('abc') }),
      ]),
      category('Variables', 'variables', 'VARIABLE'),
      category('Functions', 'functions', 'PROCEDURE'),
      category('Terminal', 'terminal', [
        block('serial_print', { TEXT: textShadow('Hello!') }),
        block('serial_available'),
        block('serial_read_text'),
        block('serial_read_number'),
      ]),
      category('Sound', 'sound', [
        block('sound_tone_for', { FREQ: { shadow: { type: 'sound_note', fields: { NOTE: '262' } } }, MS: numberShadow(250) }),
        block('sound_tone', { FREQ: numberShadow(440) }),
        block('sound_stop'),
        block('sound_note'),
      ]),
      category('Servo', 'servo', [
        block('servo_write', { ANGLE: numberShadow(90) }),
      ]),
      category('LCD', 'lcd', [
        block('lcd_print', { TEXT: textShadow('Hello!'), COL: numberShadow(0), ROW: numberShadow(0) }),
        block('lcd_clear'),
        block('lcd_setup'),
      ]),
      category('NeoPixel', 'neopixel', [
        block('neopixel_set', { INDEX: numberShadow(0), COLOUR: { shadow: { type: 'colour_pick', fields: { COLOUR: '255,0,0' } } } }),
        block('neopixel_fill', { COLOUR: { shadow: { type: 'colour_pick', fields: { COLOUR: '0,0,255' } } } }),
        block('neopixel_show'),
        block('neopixel_clear'),
        block('neopixel_brightness', { VALUE: numberShadow(50) }),
        block('neopixel_setup'),
        block('colour_pick'),
        block('colour_rgb', { R: numberShadow(255), G: numberShadow(0), B: numberShadow(128) }),
      ]),
      category('Sensors', 'sensors', [
        block('sensor_dht'),
        block('sensor_distance'),
        block('pin_analog_read'),
      ]),
    ],
  };
}

// ---- a new blocks project: blink the board's "L" LED (pin 13)

const chain = (blocks) => blocks.reduceRight((next, b) => (next ? { ...b, next: { block: next } } : b), null);
const wait = (ms) => ({ type: 'arduino_wait_ms', inputs: { MS: { shadow: { type: 'math_number', fields: { NUM: ms } } } } });
const led = (state) => ({ type: 'pin_digital_write', fields: { PIN: '13', STATE: state } });

export function starterBlocks() {
  return {
    blocks: {
      languageVersion: 0,
      blocks: [{
        type: 'arduino_program', x: 40, y: 40, deletable: false,
        inputs: { LOOP: { block: chain([led('HIGH'), wait(500), led('LOW'), wait(500)]) } },
      }],
    },
  };
}
