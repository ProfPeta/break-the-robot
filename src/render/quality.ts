/**
 * Frame-time governor. Frames that stay long cost resolution first (it is what a phone's GPU spends its time on, and the eye
 * forgives it), then the look (a smaller shadow map, a smaller reflection, at last no shadow map). When frames have been short
 * for a while it tries one step back up; a step that does not hold is not tried again for much longer, so the picture cannot flap.
 * Hidden tabs and one-off hitches (shader compiles, garbage collection) do not count.
 * Long frames that no step shortens are not the picture's fault (a phone that saves power shows 30 frames a second whatever is
 * drawn): then the picture goes back to where it was and stays there for a while.
 */
export interface QualityStep {
  /** Index into SHADOW_TIERS. */
  tier: number;
  /** Share of the pixels per axis the tier would draw. */
  scale: number;
}

export const QUALITY_STEPS: readonly QualityStep[] = [
  { tier: 0, scale: 1 },
  { tier: 0, scale: 0.8 },
  { tier: 1, scale: 0.8 },
  { tier: 1, scale: 0.62 },
  { tier: 2, scale: 0.6 },
  { tier: 2, scale: 0.45 },
];
/** Where a phone or a tablet starts: the cheap shaders from the first frame, so that nothing is compiled twice. */
export const TOUCH_STEP = 2;

export class QualityGovernor {
  /** Mean frame time (ms) of a window above which the picture gets cheaper: below about 50 fps. */
  static readonly SLOW_MS = 20;
  /** Mean below which there may be room for more (a 60 Hz screen gives 16.7). */
  static readonly FAST_MS = 17.4;
  /** Milliseconds of frames averaged per decision, and ignored after the start or a step (a step may recompile shaders). */
  static readonly WINDOW_MS = 1000;
  static readonly SETTLE_MS = 700;
  /** Steady fast time before the first try upwards; doubled after every try that did not hold. */
  static readonly TRY_UP_MS = 6000;
  /** A way down that has not made the frames this much shorter was for nothing. */
  static readonly HELPED = 0.88;
  /** How long to leave the picture alone after that. */
  static readonly PATIENCE_MS = 45000;

  private sum = 0;
  private n = 0;
  private skip = QualityGovernor.SETTLE_MS * 2;
  private fast = 0;
  private wait = QualityGovernor.TRY_UP_MS;
  private tried = false;
  /** Where the way down began, and how long the frames were there. */
  private from: { step: number; ms: number } | null = null;
  private patience = 0;

  constructor(private readonly apply: (s: QualityStep) => void, private step = 0) {}

  /** Something else is hogging the thread (a video export): forget the window and start settling again afterwards. */
  hold(): void {
    this.sum = this.n = this.fast = 0;
    this.skip = QualityGovernor.SETTLE_MS;
  }

  private go(step: number): void {
    this.step = step;
    this.hold();
    this.apply(QUALITY_STEPS[step]!);
  }

  /** Call once per drawn frame with the time since the previous one (ms). */
  sample(dtMs: number): void {
    // a pause (hidden tab, a debugger, the very first frame) is not load
    if (!(dtMs > 0) || dtMs > 400 || (typeof document !== 'undefined' && document.hidden)) {
      this.sum = this.n = 0;
      return;
    }
    if (this.skip > 0) {
      this.skip -= dtMs;
      return;
    }
    this.sum += Math.min(dtMs, 150);
    this.n++;
    if (this.sum < QualityGovernor.WINDOW_MS || this.n < 5) return;
    const mean = this.sum / this.n;
    const window = this.sum;
    this.sum = this.n = 0;
    if (this.from && mean < this.from.ms * QualityGovernor.HELPED) this.from = null;
    if (mean > QualityGovernor.SLOW_MS) {
      if (this.patience > 0) {
        this.patience -= window;
        return;
      }
      if (this.tried) this.wait *= 2;
      this.tried = false;
      // far too slow: do not walk down one step at a time
      const down = mean > 45 ? 3 : mean > 30 ? 2 : 1;
      const to = Math.min(QUALITY_STEPS.length - 1, this.step + down);
      if (to !== this.step) {
        this.from ??= { step: this.step, ms: mean };
        this.go(to);
      } else if (this.from) {
        this.patience = QualityGovernor.PATIENCE_MS;
        const back = this.from.step;
        this.from = null;
        this.go(back);
      }
      return;
    }
    this.fast = mean < QualityGovernor.FAST_MS ? this.fast + window : 0;
    if (this.step > 0 && this.fast >= this.wait) {
      this.tried = true;
      this.go(this.step - 1);
    } else if (this.fast > 4000) this.tried = false; // the last try upwards has held
  }
}
