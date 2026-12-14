// Logic-level circuit solver.
//
// Wires join part pins into base nets. Switches (buttons, keypad keys) join
// base nets dynamically into "super nets". Each super net resolves to
// 'high' | 'low' | 'floating' | 'conflict' from, in order of strength:
//   1. strong drivers: MCU outputs, part outputs, power rails and GND
//   2. weak drivers: a resistor to a strongly driven net
//   3. pull-ups / pull-downs (MCU INPUT_PULLUP)
// Anything listening on a net (MCU input pins, part models) is told when its
// level changes. Only nets touched by a change are re-evaluated.
//
// Analog: a part may drive a net with a voltage (a number, in volts) instead
// of 'high'/'low' (potentiometer wipers, sensor outputs). Digitally that reads
// as high from half the logic supply up (2.5 V on a 5 V Arduino, 1.65 V on a 3.3 V Pico). voltage(net) gives the analog value the ADC sees,
// including a resistor divider between driven nets (one level deep).

const PULL_OHMS = 35_000;          // ATmega internal pull-up (datasheet: 20-50 kOhm)

// "220", "4.7k", "10K", "1M", "1.5kΩ", "1,000,000" -> ohms (default 1 kOhm).
export function parseOhms(value) {
  const m = /^\s*([\d.]+)\s*([kKmM]?)/.exec(String(value ?? '').replace(/(\d)[,_ ](?=\d)/g, '$1'));
  const n = m ? Number(m[1]) : NaN;
  if (!Number.isFinite(n) || n <= 0) return 1000;
  return n * ({ k: 1e3, K: 1e3, m: 1e6, M: 1e6 }[m[2]] ?? 1);
}

export class Netlist {
  // vcc: the logic supply, which a 'high' output or a pull-up gives (5 V on Arduino boards, 3.3 V on the Pico).
  constructor({ vcc = 5 } = {}) {
    this.vcc = vcc;
    this.threshold = vcc / 2;
    this.ids = new Map();          // endpoint "part:pin" -> base net index
    this.parent = [];              // union-find for wires (static)
    this.frozen = false;
    this.resistors = [];           // [endpointA, endpointB]
    this.switches = [];            // { a, b, closed }
  }

  // ---------- building (static topology) ----------

  endpoint(name) {
    if (this.frozen) {
      const id = this.ids.get(name);
      if (id === undefined) throw new Error(`Unknown endpoint ${name} after freeze`);
      return id;
    }
    if (!this.ids.has(name)) {
      this.ids.set(name, this.parent.length);
      this.parent.push(this.parent.length);
    }
    return this.ids.get(name);
  }

  find(i) {
    while (this.parent[i] !== i) { this.parent[i] = this.parent[this.parent[i]]; i = this.parent[i]; }
    return i;
  }

  wire(a, b) {
    const ra = this.find(this.endpoint(a));
    const rb = this.find(this.endpoint(b));
    if (ra !== rb) this.parent[ra] = rb;
  }

  resistor(a, b, ohms = 1000) {
    this.endpoint(a); this.endpoint(b);
    this.resistors.push([a, b, ohms]);
  }

  addSwitch(a, b) {
    this.endpoint(a); this.endpoint(b);
    this.switches.push({ a, b, closed: false });
    return this.switches.length - 1;
  }

  // Assign compact base-net numbers and prepare runtime structures.
  freeze() {
    this.frozen = true;
    const roots = new Map();
    this.base = new Map();          // endpoint -> base net
    for (const [name, id] of this.ids) {
      const root = this.find(id);
      if (!roots.has(root)) roots.set(root, roots.size);
      this.base.set(name, roots.get(root));
    }
    const n = roots.size;
    this.baseCount = n;
    this.members = Array.from({ length: n }, () => []);
    for (const [name, b] of this.base) this.members[b].push(name);
    this.drivers = Array.from({ length: n }, () => new Map());
    this.watchers = Array.from({ length: n }, () => []);
    this.resAdj = Array.from({ length: n }, () => []);
    this.resEdges = Array.from({ length: n }, () => []);   // [{ to, ohms }] for voltage()
    for (const [a, b, ohms] of this.resistors) {
      const na = this.base.get(a);
      const nb = this.base.get(b);
      if (na !== nb) {
        this.resAdj[na].push(nb); this.resAdj[nb].push(na);
        this.resEdges[na].push({ to: nb, ohms }); this.resEdges[nb].push({ to: na, ohms });
      }
    }
    this.switchNets = this.switches.map((s) => ({ a: this.base.get(s.a), b: this.base.get(s.b), closed: false }));
    this.levels = new Array(n).fill('floating');
    this.rebuildSupers();
  }

  netOf(endpoint) {
    return this.base.get(endpoint) ?? -1;
  }

  // True when the endpoint shares a net with anything else.
  isConnected(endpoint) {
    const b = this.netOf(endpoint);
    if (b < 0) return false;
    const s = this.superOf[b];
    return this.superMembers[s].some((m) => this.members[m].length > 1 || m !== b) || this.resAdj[b].length > 0;
  }

  rebuildSupers() {
    const n = this.baseCount;
    const p = Array.from({ length: n }, (_, i) => i);
    const f = (i) => { while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; } return i; };
    for (const s of this.switchNets) if (s.closed) p[f(s.a)] = f(s.b);
    this.superOf = new Array(n);
    const map = new Map();
    for (let i = 0; i < n; i++) {
      const r = f(i);
      if (!map.has(r)) map.set(r, map.size);
      this.superOf[i] = map.get(r);
    }
    this.superCount = map.size;
    this.superMembers = Array.from({ length: map.size }, () => []);
    for (let i = 0; i < n; i++) this.superMembers[this.superOf[i]].push(i);
    this.superRes = Array.from({ length: map.size }, () => new Set());
    for (let i = 0; i < n; i++) {
      for (const j of this.resAdj[i]) {
        if (this.superOf[j] !== this.superOf[i]) this.superRes[this.superOf[i]].add(this.superOf[j]);
      }
    }
    this.superStrong = new Array(map.size).fill(null);
    this.superLevel = new Array(map.size).fill(null);
    for (let s = 0; s < map.size; s++) this.superStrong[s] = this.strongLevel(s);
    for (let s = 0; s < map.size; s++) this.resolve(s);
  }

  // ---------- runtime ----------

  // level: 'high' | 'low' | 'pullup' | 'pulldown' | volts (number) | null (released)
  setDriver(net, key, level) {
    if (net < 0) return;
    const d = this.drivers[net];
    if ((d.get(key) ?? null) === level) return;
    if (level === null) d.delete(key); else d.set(key, level);
    this.update(this.superOf[net]);
  }

  // Voltage of a strongly or analog-driven super net, else null.
  drivenVolts(s) {
    let high = false;
    let low = false;
    let sum = 0;
    let count = 0;
    for (const b of this.superMembers[s]) {
      for (const v of this.drivers[b].values()) {
        if (v === 'high') high = true;
        else if (v === 'low') low = true;
        else if (typeof v === 'number') { sum += v; count++; }
      }
    }
    if (high || low) return high && low ? this.vcc / 2 : high ? this.vcc : 0;
    return count ? sum / count : null;
  }

  // Analog voltage on a net (what analogRead() sees), or null when it floats.
  voltage(net) {
    return this.source(net)?.volts ?? null;
  }

  // What drives a net, as a voltage behind a resistance (its Thevenin equivalent):
  // { volts, ohms }, or null when it floats. A strongly or analog-driven net is a
  // source with no resistance; otherwise the resistors to driven nets and an
  // internal pull-up or pull-down act in parallel (one level deep, like resolve()).
  // LEDs use it to work out their current.
  source(net) {
    if (net < 0) return null;
    const s = this.superOf[net];
    const driven = this.drivenVolts(s);
    if (driven !== null) return { volts: driven, ohms: 0 };
    let conductance = 0;
    let current = 0;
    for (const b of this.superMembers[s]) {
      for (const { to, ohms } of this.resEdges[b]) {
        const t = this.superOf[to];
        if (t === s) continue;
        const v = this.drivenVolts(t);
        if (v === null) continue;
        conductance += 1 / ohms;
        current += v / ohms;
      }
    }
    const strong = this.superStrong[s];
    if (strong === 'pullup') { conductance += 1 / PULL_OHMS; current += this.vcc / PULL_OHMS; }
    if (strong === 'pulldown') conductance += 1 / PULL_OHMS;
    return conductance ? { volts: current / conductance, ohms: 1 / conductance } : null;
  }

  setSwitch(index, closed) {
    const s = this.switchNets[index];
    if (!s || s.closed === closed) return;
    s.closed = closed;
    this.rebuildSupers();
  }

  watch(net, callback) {
    if (net < 0) return;
    this.watchers[net].push(callback);
  }

  level(net) {
    return net < 0 ? 'floating' : this.levels[net];
  }

  strongLevel(s) {
    let high = false;
    let low = false;
    let pullup = false;
    let pulldown = false;
    let volts = 0;
    let analog = 0;
    for (const b of this.superMembers[s]) {
      for (const v of this.drivers[b].values()) {
        if (v === 'high') high = true;
        else if (v === 'low') low = true;
        else if (v === 'pullup') pullup = true;
        else if (v === 'pulldown') pulldown = true;
        else if (typeof v === 'number') { volts += v; analog++; }
      }
    }
    if (high && low) return 'conflict';
    if (high) return 'high';
    if (low) return 'low';
    if (analog) return volts / analog >= this.threshold ? 'high' : 'low';
    if (pullup && !pulldown) return 'pullup';
    if (pulldown && !pullup) return 'pulldown';
    return null;
  }

  // Strong drive wins; otherwise a resistor to a strongly driven net;
  // otherwise internal pull resistors; otherwise floating.
  resolve(s) {
    const strong = this.superStrong[s];
    let level;
    if (strong === 'high' || strong === 'low' || strong === 'conflict') {
      level = strong;
    } else {
      let weak = null;
      for (const t of this.superRes[s]) {
        const ts = this.superStrong[t];
        if (ts !== 'high' && ts !== 'low') continue;
        weak = weak === null || weak === ts ? ts : 'floating';
      }
      if (weak === 'high' || weak === 'low') level = weak;
      else if (strong === 'pullup') level = 'high';
      else if (strong === 'pulldown') level = 'low';
      else level = 'floating';
    }
    const changed = this.superLevel[s] !== level;
    this.superLevel[s] = level;
    const notify = [];
    for (const b of this.superMembers[s]) {
      if (this.levels[b] !== level) {
        this.levels[b] = level;
        notify.push(b);
      }
    }
    for (const b of notify) for (const cb of this.watchers[b]) cb(level);
    return changed;
  }

  update(s) {
    const strong = this.strongLevel(s);
    const strongChanged = strong !== this.superStrong[s];
    this.superStrong[s] = strong;
    this.resolve(s);
    // A neighbour's weak level depends on our strong level.
    if (strongChanged) for (const t of this.superRes[s]) this.resolve(t);
  }
}
