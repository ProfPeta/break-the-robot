/**
 * Frame-time governor: if frames stay long for a while it asks the viewer for the next cheaper look (smaller shadow map and
 * pixel ratio, then no shadow map). It only steps down, never back up, so the picture cannot flap. Hidden tabs and one-off
 * hitches (shader compiles, GC) do not count.
 */
export class QualityGovernor {
  /** Average frame time (ms) over a window above which the next tier is needed: below about 42 fps. */
  static readonly LIMIT_MS = 24;
  /** Seconds of frames averaged per decision (at least MIN_FRAMES of them), and seconds ignored after the start or a step (a step recompiles shaders). */
  static readonly WINDOW_S = 1.5;
  static readonly MIN_FRAMES = 20;
  static readonly SETTLE_S = 2;
  /** Tiers the governor may use (0 is the best). */
  static readonly MAX_TIER = 2;

  private sum = 0;
  private n = 0;
  /** Milliseconds still to ignore. */
  private skip = QualityGovernor.SETTLE_S * 1000;
  private tier = 0;

  constructor(private readonly stepDown: () => void) {}

  /** Something else is hogging the thread (a video export): forget the window and start settling again afterwards. */
  hold(): void {
    this.sum = this.n = 0;
    this.skip = QualityGovernor.SETTLE_S * 1000;
  }

  /** Call once per drawn frame with the time since the previous one (ms). */
  sample(dtMs: number): void {
    if (this.tier >= QualityGovernor.MAX_TIER) return;
    // a pause (hidden tab, a debugger, the very first frame) is not load
    if (!(dtMs > 0) || dtMs > 250 || (typeof document !== 'undefined' && document.hidden)) {
      this.sum = this.n = 0;
      return;
    }
    if (this.skip > 0) {
      this.skip -= dtMs;
      return;
    }
    this.sum += Math.min(dtMs, 100);
    this.n++;
    if (this.sum < QualityGovernor.WINDOW_S * 1000 || this.n < QualityGovernor.MIN_FRAMES) return;
    const mean = this.sum / this.n;
    this.sum = this.n = 0;
    if (mean > QualityGovernor.LIMIT_MS) {
      this.tier++;
      this.skip = QualityGovernor.SETTLE_S * 1000;
      this.stepDown();
    }
  }
}
