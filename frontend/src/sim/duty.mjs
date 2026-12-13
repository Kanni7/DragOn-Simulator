// Tracks how long a light (LED, display segment) has been on, so the UI can
// show multiplexed displays and PWM brightness the way the eye sees them.
// Keeps the switching edges of the last `keepCycles`, so a reading always
// covers exactly the requested window, however rarely it is taken.

export class DutyTracker {
  constructor(clock, keepCycles = 4_000_000) {
    this.clock = clock;           // () => current CPU cycle count
    this.keep = keepCycles;       // how much edge history to keep
    this.on = false;
    this.created = clock();
    this.edges = [];              // cycle counts at which the state toggled
    this.head = 0;                // edges before `head` are discarded
  }

  set(on) {
    if (on === this.on) return;
    const now = this.clock();
    this.on = on;
    this.edges.push(now);
    const oldest = now - this.keep;
    while (this.head < this.edges.length - 1 && this.edges[this.head] < oldest) this.head++;
    if (this.head > 4096 && this.head * 2 > this.edges.length) {
      this.edges = this.edges.slice(this.head);
      this.head = 0;
    }
  }

  // Fraction of the last `windowCycles` (up to keepCycles) spent on.
  // A light that switched at most once in the window is simply on or off:
  // averaging is for multiplexing and PWM, and would otherwise blur a plain
  // change (e.g. a shift register's new digit) across the window.
  duty(windowCycles) {
    const now = this.clock();
    const start = Math.max(now - windowCycles, this.created);
    if (now <= start) return this.on ? 1 : 0;
    let state = this.on;
    let t = now;
    let onCycles = 0;
    let edges = 0;
    for (let i = this.edges.length - 1; i >= this.head; i--) {
      const edge = this.edges[i];
      if (edge <= start) break;
      if (state) onCycles += t - edge;
      t = edge;
      state = !state;
      edges++;
    }
    if (edges <= 1) return this.on ? 1 : 0;
    if (state) onCycles += t - start;
    return onCycles / (now - start);
  }
}
