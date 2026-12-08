// The trading decision: a selective trend follower, one decision per candle line.
//
// The shape of it: each asset is traded on its own trend, and only on strong
// ones. A buy needs the fast average above the slow one, a 12-line return
// above 1.6% (3% to re-enter after an exit), a 48-line return above zero,
// the market as a whole not falling, and the signal to hold for two of the
// asset's lines in a row. A position is sold whole when the fast average
// drops under the slow one while the 12-line return has turned negative.
// Between trades on one asset there are at least four steps of quiet.
//
// Why so strict: the fee is 0.3% a trade and a round trip costs 0.6% against
// 15-minute moves of a few tenths of a percent, so every weak signal is a
// losing trade on average. The backtests behind these numbers are in
// STRATEGY.md. Sizes are 25% of holdings for ETH and SOL, 20% for the more
// volatile RAY, each floored to what the shadow balance can actually spend.
// No order is opened in the last two steps: one decided there either never
// fills or fills for a single candle before the forced close, which is a fee
// paid for noise.

import { PBTC_PER_BTC, ShadowLedger } from './ledger.ts';
import { AssetSeries } from './indicators.ts';

export const ASSETS = ['ETH', 'SOL', 'RAY'] as const;
type Asset = (typeof ASSETS)[number];

const FAST_SPAN = 6;
const SLOW_SPAN = 24;
const RETURN_WINDOW = 12;
const LONG_WINDOW = 48;
const BUY_RETURN = 0.016;
const REBUY_RETURN = 0.03;
const COOLDOWN_STEPS = 4;
const CONFIRM_LINES = 2;
const LAST_BUY_STEP = 285;
const TOTAL_STEPS = 288;
const MIN_PCT = 20;

const SIZES: Record<Asset, number> = { ETH: 25, SOL: 25, RAY: 20 };

interface AssetState {
  series: AssetSeries;
  exited: boolean;
  streak: number;
  lastTradeStep: number;
}

export type Decision = { action: 'hold' } | { action: 'buy' | 'sell'; pct: number };

export class Strategy {
  private readonly ledger = new ShadowLedger(ASSETS);
  private readonly states = new Map<Asset, AssetState>();
  private lastT: number | null = null;
  private stepIdx = -1;

  constructor() {
    const fastAlpha = 2 / (FAST_SPAN + 1);
    const slowAlpha = 2 / (SLOW_SPAN + 1);
    for (const asset of ASSETS) {
      this.states.set(asset, {
        series: new AssetSeries(fastAlpha, slowAlpha),
        exited: false,
        streak: 0,
        lastTradeStep: -1_000_000,
      });
    }
  }

  decide(asset: Asset, t: number, open: bigint, close: bigint): Decision {
    if (this.lastT === null || t !== this.lastT) {
      this.stepIdx += 1;
      this.lastT = t;
    }
    const state = this.states.get(asset)!;
    this.ledger.resolve(asset, t, open);
    this.ledger.mark(asset, close);
    state.series.push(close);

    const equity = this.ledger.equity();
    const holding = this.ledger.position(asset) > 0n;
    const emaUp = state.series.emaUp;
    const ret12 = state.series.logReturn(RETURN_WINDOW);

    if (holding) {
      // Exit whole when the short trend has turned and the return with it.
      if (!emaUp && ret12 !== null && ret12 < 0) {
        return this.sellAll(asset, t, equity, close, state);
      }
      return { action: 'hold' };
    }

    // Flat: build the entry signal. The streak only moves on lines answered
    // while flat, and is never reset by a trade: after an exit, one fresh
    // confirming line is enough to re-enter, at the stricter threshold.
    let signal = false;
    if (ret12 !== null && emaUp) {
      const threshold = state.exited ? REBUY_RETURN : BUY_RETURN;
      const ret48 = state.series.logReturn(LONG_WINDOW);
      const market = this.marketReturn();
      if (ret12 > threshold && (ret48 === null || ret48 > 0) && !(market !== null && market < 0)) {
        signal = true;
      }
    }
    state.streak = signal ? state.streak + 1 : 0;
    if (state.streak < CONFIRM_LINES) return { action: 'hold' };
    return this.buy(asset, t, equity, state);
  }

  /** Mean 12-line return across the assets that have one, or null. */
  private marketReturn(): number | null {
    let sum = 0;
    let count = 0;
    for (const asset of ASSETS) {
      const ret = this.states.get(asset)!.series.logReturn(RETURN_WINDOW);
      if (ret !== null) {
        sum += ret;
        count += 1;
      }
    }
    return count === 0 ? null : sum / count;
  }

  private buy(asset: Asset, t: number, equity: bigint, state: AssetState): Decision {
    if (TOTAL_STEPS - 1 - this.stepIdx <= 2) return { action: 'hold' };
    if (this.stepIdx - state.lastTradeStep < COOLDOWN_STEPS) return { action: 'hold' };
    const pct = SIZES[asset];
    let spend = (equity * BigInt(pct)) / 100n;
    let pctUse = pct;
    const available = this.ledger.available();
    if (spend > available) {
      spend = available;
      const fitted = equity === 0n ? 0 : Number((spend * 100n) / equity);
      if (fitted < MIN_PCT) return { action: 'hold' };
      pctUse = fitted;
    }
    const amount = (equity * BigInt(pctUse)) / 100n;
    this.ledger.placeBuy(asset, amount, t);
    state.lastTradeStep = this.stepIdx;
    state.exited = false;
    return { action: 'buy', pct: pctUse };
  }

  private sellAll(asset: Asset, t: number, equity: bigint, close: bigint, state: AssetState): Decision {
    if (this.ledger.pendingOrder(asset)?.side === 'sell') return { action: 'hold' };
    const want = (equity * PBTC_PER_BTC) / close;
    if (want <= 0n) return { action: 'hold' };
    const qty = want < this.ledger.position(asset) ? want : this.ledger.position(asset);
    this.ledger.placeSell(asset, qty, t);
    state.lastTradeStep = this.stepIdx;
    state.exited = true;
    return { action: 'sell', pct: 100 };
  }
}
