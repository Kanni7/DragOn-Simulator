// Keeps simulated time in step with wall-clock time.
// Each frame runs enough CPU cycles to catch up, within a CPU budget so the
// page stays responsive. If the host can't keep up, the reported speed drops
// below 100% instead of the page freezing.
//
// pause() freezes simulated time; resume() carries on from the same instant,
// without catching up on the time spent paused. stop() ends the run for good.

export class RealtimeLoop {
  constructor(sim, {
    now = () => performance.now(),
    schedule = (fn) => requestAnimationFrame(fn),
    budgetMs = 12,
    sliceCycles = 20_000,
    maxLagMs = 100,
    onStats = () => {},
    onFrame = () => {},
  } = {}) {
    Object.assign(this, { sim, now, schedule, budgetMs, sliceCycles, maxLagMs, onStats, onFrame });
    this.running = false;
    this.paused = false;
    this.pending = false;   // a frame is already scheduled: never schedule a second one
    this.frame = this.frame.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this.restartClock();
  }

  stop() {
    this.running = false;
    this.paused = false;
  }

  pause() {
    if (!this.running || this.paused) return;
    this.paused = true;
  }

  resume() {
    if (!this.running || !this.paused) return;
    this.paused = false;
    this.restartClock();
  }

  // Count time from now: nothing to catch up on, a fresh speed measurement.
  restartClock() {
    this.lastWall = this.now();
    this.windowWall = this.lastWall;
    this.windowCycles = 0;
    this.debtCycles = 0;
    this.scheduleFrame();
  }

  scheduleFrame() {
    if (this.pending) return;
    this.pending = true;
    this.schedule(this.frame);
  }

  frame() {
    this.pending = false;
    if (!this.running || this.paused || this.sim.stopped) return;
    const now = this.now();
    const cyclesPerMs = this.sim.clockHz / 1000;
    this.debtCycles += (now - this.lastWall) * cyclesPerMs;
    this.lastWall = now;
    // Drop lag beyond maxLagMs (e.g. a background tab) rather than racing to catch up.
    this.debtCycles = Math.min(this.debtCycles, this.maxLagMs * cyclesPerMs);

    const started = this.now();
    while (this.debtCycles > 0 && this.running && !this.paused && this.now() - started < this.budgetMs) {
      const ran = this.sim.runCycles(Math.min(this.sliceCycles, Math.ceil(this.debtCycles)));
      if (ran === 0) break;
      this.debtCycles -= ran;
      this.windowCycles += ran;
    }

    this.onFrame();
    const windowMs = now - this.windowWall;
    if (windowMs >= 500) {
      this.onStats({ speed: this.windowCycles / (windowMs * cyclesPerMs), timeMs: this.sim.timeMs });
      this.windowWall = now;
      this.windowCycles = 0;
    }
    if (this.running && !this.paused) this.scheduleFrame();
  }
}
