// Per-asset price history: the two exponential moving averages and the
// trailing log returns the strategy reads. Nothing here knows about money;
// it only turns a stream of closes into trend facts.

export class AssetSeries {
  private readonly closes: bigint[] = [];
  private emaFast: number | null = null;
  private emaSlow: number | null = null;
  private readonly fastAlpha: number;
  private readonly slowAlpha: number;

  constructor(fastAlpha: number, slowAlpha: number) {
    this.fastAlpha = fastAlpha;
    this.slowAlpha = slowAlpha;
  }

  /** Add one close, in line order. The first close seeds both averages. */
  push(close: bigint): void {
    this.closes.push(close);
    const price = Number(close);
    if (this.emaFast === null || this.emaSlow === null) {
      this.emaFast = price;
      this.emaSlow = price;
      return;
    }
    this.emaFast = this.fastAlpha * price + (1 - this.fastAlpha) * this.emaFast;
    this.emaSlow = this.slowAlpha * price + (1 - this.slowAlpha) * this.emaSlow;
  }

  /** The fast average sits above the slow one: the short trend points up. */
  get emaUp(): boolean {
    return this.emaFast !== null && this.emaSlow !== null && this.emaFast > this.emaSlow;
  }

  /**
   * Log return over the last n closes: log(close now / close n lines ago), or
   * null until n+1 closes have been seen. A 12-line window is three hours.
   */
  logReturn(n: number): number | null {
    const len = this.closes.length;
    if (len <= n) return null;
    const now = Number(this.closes[len - 1]);
    const then = Number(this.closes[len - 1 - n]);
    if (then <= 0) return null;
    return Math.log(now / then);
  }
}
