// Input parts for free-form circuits: potentiometers, joystick, switches and
// sensor modules. Analog outputs drive their pin with a voltage (the netlist
// turns that into what analogRead() and digitalRead() see). Every part checks
// its own VCC/GND pins: an unpowered module drives nothing.
//
// Behaviour follows the parts' public datasheets and the formulas in Wokwi's
// public part documentation (photoresistor and NTC sketches), so sketches
// written for those parts read the same values here.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

// Supply voltages of a module, or null while VCC or GND is not connected.
function supply(ctx, vccPin = 'VCC', gndPin = 'GND') {
  const vcc = ctx.voltage(vccPin);
  const gnd = ctx.voltage(gndPin);
  if (vcc === null || gnd === null || vcc - gnd < 1) return null;
  return { vcc, gnd };
}

// Base for modules whose outputs depend on their supply: recomputed whenever
// VCC or GND changes and whenever the user moves a control.
class PoweredPart {
  constructor(ctx, { vcc = 'VCC', gnd = 'GND' } = {}) {
    this.ctx = ctx;
    this.vccPin = vcc;
    this.gndPin = gnd;
  }

  attach() {
    this.ctx.watch(this.vccPin, () => this.update());
    this.ctx.watch(this.gndPin, () => this.update());
    this.update();
  }

  power() {
    return supply(this.ctx, this.vccPin, this.gndPin);
  }

  // Drive `pin` to a fraction (0-1) of the supply, or release it when unpowered.
  driveFraction(pin, fraction) {
    const p = this.power();
    this.ctx.drive(pin, p ? p.gnd + clamp(fraction, 0, 1) * (p.vcc - p.gnd) : null);
  }

  driveDigital(pin, high) {
    this.ctx.drive(pin, this.power() ? (high ? 'high' : 'low') : null);
  }
}

// ---------------------------------------------------------------- potentiometers

// Rotary (wokwi-potentiometer) or slide potentiometer: SIG = GND + value/1023 x (VCC - GND).
// The "value" attribute (0-1023) is the starting position.
export class Potentiometer extends PoweredPart {
  static pins = ['GND', 'SIG', 'VCC'];

  constructor(ctx) {
    super(ctx);
    this.value = clamp(num(ctx.attrs.value, 0), 0, 1023);
  }

  // A resistor track: wired either way round it works (SIG then runs from GND's side to VCC's).
  power() {
    const vcc = this.ctx.voltage('VCC');
    const gnd = this.ctx.voltage('GND');
    if (vcc === null || gnd === null || Math.abs(vcc - gnd) < 1) return null;
    return { vcc, gnd };
  }

  update() {
    this.driveFraction('SIG', this.value / 1023);
  }

  input(event) {
    if (event.type !== 'value') return;
    this.value = clamp(num(event.value, this.value), 0, 1023);
    this.update();
  }

  state() {
    return { value: this.value };
  }
}

export class SlidePotentiometer extends Potentiometer {
  static pins = ['VCC', 'SIG', 'GND'];
}

// Analog joystick (two potentiometers + push switch). At rest both axes read
// VCC/2; up raises VERT, left raises HORZ (as in Wokwi's part docs).
// x, y in -1..1: x = +1 is fully left, y = +1 fully up. SEL closes to GND.
export class AnalogJoystick extends PoweredPart {
  static pins = ['VCC', 'VERT', 'HORZ', 'SEL', 'GND'];

  constructor(ctx) {
    super(ctx);
    this.x = 0;
    this.y = 0;
    this.pressed = false;
  }

  declare() {
    this.sw = this.ctx.addSwitch('SEL', 'GND');
  }

  update() {
    this.driveFraction('HORZ', (this.x + 1) / 2);
    this.driveFraction('VERT', (this.y + 1) / 2);
  }

  input(event) {
    if (event.type === 'move') {
      this.x = clamp(num(event.x, 0), -1, 1);
      this.y = clamp(num(event.y, 0), -1, 1);
      this.update();
    } else if (event.type === 'press' || event.type === 'release') {
      this.pressed = event.type === 'press';
      this.ctx.setSwitch(this.sw, this.pressed);
    }
  }

  state() {
    return { x: this.x, y: this.y, pressed: this.pressed };
  }
}

// ---------------------------------------------------------------- switches

// Slide switch (SPDT): pin 2 is common, joined to pin 1 (value 0, handle left)
// or to pin 3 (value 1, handle right).
export class SlideSwitch {
  static pins = ['1', '2', '3'];

  constructor(ctx) {
    this.ctx = ctx;
    this.value = num(ctx.attrs.value, 0) ? 1 : 0;
  }

  declare() {
    this.left = this.ctx.addSwitch('2', '1');
    this.right = this.ctx.addSwitch('2', '3');
  }

  attach() {
    this.apply();
  }

  apply() {
    this.ctx.setSwitch(this.left, this.value === 0);
    this.ctx.setSwitch(this.right, this.value === 1);
  }

  input(event) {
    if (event.type !== 'value') return;
    this.value = event.value ? 1 : 0;
    this.apply();
  }

  state() {
    return { value: this.value };
  }
}

// 8-way DIP switch: switch n joins pin "na" to pin "nb" when on.
export class DipSwitch8 {
  static pins = ['1a', '2a', '3a', '4a', '5a', '6a', '7a', '8a', '8b', '7b', '6b', '5b', '4b', '3b', '2b', '1b'];

  constructor(ctx) {
    this.ctx = ctx;
    const initial = Array.isArray(ctx.attrs.values) ? ctx.attrs.values : [];
    this.values = Array.from({ length: 8 }, (_, i) => (initial[i] ? 1 : 0));
  }

  declare() {
    this.switches = this.values.map((_, i) => this.ctx.addSwitch(`${i + 1}a`, `${i + 1}b`));
  }

  attach() {
    this.values.forEach((v, i) => this.ctx.setSwitch(this.switches[i], !!v));
  }

  input(event) {
    if (event.type === 'values' && Array.isArray(event.values)) {
      event.values.slice(0, 8).forEach((v, i) => { this.values[i] = v ? 1 : 0; });
    } else if (event.type === 'toggle' && event.index >= 0 && event.index < 8) {
      this.values[event.index] ^= 1;
    } else {
      return;
    }
    this.attach();
  }

  state() {
    return { values: [...this.values] };
  }
}

// Tilt switch module: OUT is high while tilted, low while upright (own model:
// the module's comparator output, clicked or toggled in the part controls).
export class TiltSwitch extends PoweredPart {
  static pins = ['GND', 'VCC', 'OUT'];

  constructor(ctx) {
    super(ctx);
    this.tilted = false;
  }

  update() {
    this.driveDigital('OUT', this.tilted);
  }

  input(event) {
    if (event.type === 'value') this.tilted = !!event.value;
    else if (event.type === 'toggle') this.tilted = !this.tilted;
    else return;
    this.update();
  }

  state() {
    return { tilted: this.tilted };
  }
}

// ---------------------------------------------------------------- sensor modules

// Photoresistor (LDR) module: AO from the LDR in a divider with a 10 kOhm resistor,
// R_ldr = RL10 x 10^gamma / lux^gamma (RL10 = 50 kOhm, gamma = 0.7). So Wokwi's
// example converts analogRead() back to the same lux. DO goes low (module LED on)
// when the light is brighter than the threshold (AO below `threshold` volts).
export class Photoresistor extends PoweredPart {
  static pins = ['VCC', 'GND', 'DO', 'AO'];

  constructor(ctx) {
    super(ctx);
    this.lux = clamp(num(ctx.attrs.lux, 500), 0.1, 100_000);
    this.rl10 = num(ctx.attrs.rl10, 50);
    this.gamma = num(ctx.attrs.gamma, 0.7);
    this.threshold = num(ctx.attrs.threshold, 2.5);
  }

  resistance() {
    return (this.rl10 * 1000 * 10 ** this.gamma) / this.lux ** this.gamma;
  }

  fraction() {
    const r = this.resistance();
    return r / (r + 10_000);
  }

  update() {
    const fraction = this.fraction();
    this.driveFraction('AO', fraction);
    const p = this.power();
    this.dark = p ? fraction * (p.vcc - p.gnd) >= this.threshold : false;
    this.driveDigital('DO', this.dark);
  }

  input(event) {
    if (event.type !== 'value') return;
    this.lux = clamp(num(event.value, this.lux), 0.1, 100_000);
    this.update();
  }

  state() {
    return { lux: this.lux, powered: !!this.power(), ledDO: !!this.power() && !this.dark };
  }
}

// NTC thermistor module (10 kOhm at 25 °C, beta 3950) in a divider with 10 kOhm:
// OUT = VCC x R_ntc / (R_ntc + 10k). Wokwi's example
//   1 / (log(1 / (1023. / analog - 1)) / BETA + 1.0 / 298.15) - 273.15
// turns analogRead() back into °C.
export class NtcTemperature extends PoweredPart {
  static pins = ['GND', 'VCC', 'OUT'];

  constructor(ctx) {
    super(ctx);
    this.temperature = clamp(num(ctx.attrs.temperature, 24), -40, 125);
    this.beta = num(ctx.attrs.beta, 3950);
  }

  update() {
    const t = this.temperature + 273.15;
    const ratio = Math.exp(this.beta * (1 / t - 1 / 298.15));   // R_ntc / 10k
    this.driveFraction('OUT', ratio / (ratio + 1));
  }

  input(event) {
    if (event.type !== 'value') return;
    this.temperature = clamp(num(event.value, this.temperature), -40, 125);
    this.update();
  }

  state() {
    return { temperature: this.temperature };
  }
}

// PIR motion sensor (HC-SR501): OUT goes high when motion is detected and stays
// high for `delayTime` seconds (default 5); retriggered motion extends it.
export class PirMotion extends PoweredPart {
  static pins = ['VCC', 'OUT', 'GND'];

  constructor(ctx) {
    super(ctx);
    this.delayMs = clamp(num(ctx.attrs.delayTime, 5), 0.1, 300) * 1000;
    this.until = -1;
    this.generation = 0;
  }

  update() {
    this.driveDigital('OUT', this.ctx.timeMs() < this.until);
  }

  input(event) {
    if (event.type !== 'motion') return;
    this.until = this.ctx.timeMs() + this.delayMs;
    const generation = ++this.generation;
    this.update();
    this.ctx.after(Math.round((this.delayMs / 1000) * this.ctx.clockHz), () => {
      if (generation === this.generation) this.update();
    });
  }

  state() {
    return { active: this.ctx.timeMs() < this.until };
  }
}

// HC-SR04 ultrasonic sensor: a >= 10 us pulse on TRIG starts a measurement;
// ~0.5 ms later ECHO goes high for the sound's round trip, 58.3 us per cm
// (343 m/s). Range 2-400 cm; "distance" attribute in cm.
export class Ultrasonic extends PoweredPart {
  static pins = ['VCC', 'TRIG', 'ECHO', 'GND'];

  constructor(ctx) {
    super(ctx);
    this.distance = clamp(num(ctx.attrs.distance, 100), 2, 400);
    this.trigAt = null;
    this.busy = false;
    this.pings = 0;
  }

  attach() {
    super.attach();
    this.ctx.watch('TRIG', (level) => {
      const now = this.ctx.cycles();
      if (level === 'high') { this.trigAt = now; return; }
      if (this.trigAt === null) return;
      const us = ((now - this.trigAt) / this.ctx.clockHz) * 1e6;
      this.trigAt = null;
      if (us >= 8 && !this.busy && this.power()) this.ping();
    });
  }

  update() {
    if (!this.busy) this.driveDigital('ECHO', false);
  }

  ping() {
    this.busy = true;
    this.pings++;
    const cyclesPerUs = this.ctx.clockHz / 1e6;
    const echoUs = (this.distance * 2 * 1e4) / 343;      // round trip: cm -> us
    this.ctx.after(Math.round(500 * cyclesPerUs), () => {
      this.ctx.drive('ECHO', 'high');
      this.ctx.after(Math.round(echoUs * cyclesPerUs), () => {
        this.busy = false;
        this.update();
      });
    });
  }

  input(event) {
    if (event.type !== 'value') return;
    this.distance = clamp(num(event.value, this.distance), 2, 400);
  }

  state() {
    return { distance: this.distance };
  }
}

// DHT22 (AM2302) temperature and humidity sensor on one data wire (pin "SDA").
// The host pulls the line low for >= 1 ms and releases it; 30 us later the
// sensor answers 80 us low, 80 us high, then 40 bits (each 50 us low, then
// 26 us high for 0 or 70 us high for 1): humidity x 10, temperature x 10
// (bit 15 = negative), checksum. Timings from the AM2302 datasheet.
export class Dht22 extends PoweredPart {
  static pins = ['VCC', 'SDA', 'NC', 'GND'];

  constructor(ctx) {
    super(ctx);
    this.temperature = clamp(num(ctx.attrs.temperature, 24), -40, 80);
    this.humidity = clamp(num(ctx.attrs.humidity, 40), 0, 100);
    this.lowAt = null;
    this.busy = false;
    this.reads = 0;
  }

  attach() {
    super.attach();
    this.ctx.watch('SDA', (level) => {
      if (this.busy) return;                   // our own answer
      const now = this.ctx.cycles();
      if (level === 'low') { this.lowAt = now; return; }
      if (level !== 'high' || this.lowAt === null) return;
      const us = ((now - this.lowAt) / this.ctx.clockHz) * 1e6;
      this.lowAt = null;
      if (us >= 500 && this.power()) this.respond();
    });
  }

  update() {}

  frame() {
    const h = Math.round(this.humidity * 10);
    const t = Math.round(Math.abs(this.temperature) * 10) | (this.temperature < 0 ? 0x8000 : 0);
    const bytes = [h >> 8, h & 0xff, t >> 8, t & 0xff];
    bytes.push((bytes[0] + bytes[1] + bytes[2] + bytes[3]) & 0xff);
    return bytes;
  }

  respond() {
    this.busy = true;
    this.reads++;
    // [level, duration in us] steps after the host releases the line.
    const steps = [['pullup', 30], ['low', 80], ['pullup', 80]];
    for (const byte of this.frame()) {
      for (let bit = 7; bit >= 0; bit--) steps.push(['low', 50], ['pullup', (byte >> bit) & 1 ? 70 : 26]);
    }
    steps.push(['low', 50]);
    const cyclesPerUs = this.ctx.clockHz / 1e6;
    let i = 0;
    const next = () => {
      if (i >= steps.length) {
        this.ctx.drive('SDA', null);
        this.busy = false;
        return;
      }
      const [level, us] = steps[i++];
      this.ctx.drive('SDA', level);
      this.ctx.after(Math.round(us * cyclesPerUs), next);
    };
    next();
  }

  input(event) {
    if (event.type === 'temperature') this.temperature = clamp(num(event.value, this.temperature), -40, 80);
    else if (event.type === 'humidity') this.humidity = clamp(num(event.value, this.humidity), 0, 100);
  }

  state() {
    return { temperature: this.temperature, humidity: this.humidity };
  }
}
