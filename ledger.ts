// Shadow bookkeeping for the btc-ledger replay: the exact integer arithmetic the
// house engine uses, kept from the bot's side of the wire so every decision is
// sized against the balances the replay will actually see.
//
// The bot never sees a balance. It rebuilds one from the candle lines alone:
// an order decided on one step fills at the next step's open, so when an
// asset's line arrives the order decided on its previous line has just filled
// (or was rejected, when the asset skipped a step). Buys reserve their spend
// until the fill is observed; sells only release their proceeds once the fill
// is observed. That keeps the shadow balance conservative inside a step,
// where the fills of the assets whose lines come later have not been seen yet.

export const PBTC_PER_BTC = 10n ** 12n;
export const QTY_PER_UNIT = 10n ** 12n;
export const STEP_MS = 15 * 60_000;

/** pBTC a quantity of the asset is worth at a price: floor(q * p / 10^12). */
export function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / QTY_PER_UNIT;
}

/** What survives the 0.3% fee: floor(x * 9970 / 10000). */
export function afterFee(x: bigint): bigint {
  return (x * 9970n) / 10_000n;
}

export type Side = 'buy' | 'sell';

export interface PendingOrder {
  side: Side;
  /** A buy's spend in pBTC, or a sell's quantity in 10^-12 units. */
  amount: bigint;
  /** The close time of the line the order was decided on. */
  t: number;
}

export class ShadowLedger {
  private btc: bigint = PBTC_PER_BTC;
  private readonly qty = new Map<string, bigint>();
  private readonly latest = new Map<string, bigint>();
  private readonly pending = new Map<string, PendingOrder>();

  constructor(assets: readonly string[]) {
    for (const asset of assets) {
      this.qty.set(asset, 0n);
      this.latest.set(asset, 0n);
    }
  }

  /**
   * Settle the order decided on this asset's previous line. It filled at this
   * line's open when this line is exactly one step later; otherwise the asset
   * had no candle at the next step and the order was rejected. Either way the
   * pending order is gone after this call.
   */
  resolve(asset: string, t: number, open: bigint): void {
    const order = this.pending.get(asset);
    if (order === undefined) return;
    this.pending.delete(asset);
    if (t !== order.t + STEP_MS) return;
    if (order.side === 'buy') {
      const qty = (afterFee(order.amount) * QTY_PER_UNIT) / open;
      if (qty === 0n) return; // Rejected at the fill: takes no BTC.
      this.btc -= order.amount;
      this.qty.set(asset, this.qty.get(asset)! + qty);
      return;
    }
    const proceeds = afterFee(valueOf(order.amount, open));
    this.btc += proceeds;
    this.qty.set(asset, this.qty.get(asset)! - order.amount);
  }

  /** Record an asset's latest close, for marking positions. */
  mark(asset: string, close: bigint): void {
    this.latest.set(asset, close);
  }

  /** Total holdings: BTC plus every position at its latest close, no fee. */
  equity(): bigint {
    let total = this.btc;
    for (const [asset, qty] of this.qty) {
      if (qty > 0n) total += valueOf(qty, this.latest.get(asset)!);
    }
    return total;
  }

  /**
   * What a new buy may spend: the shadow BTC balance less the spend of every
   * buy still waiting to fill. That is the quantity the replay checks a buy
   * against, kept conservative for fills not yet observed.
   */
  available(): bigint {
    let reserved = 0n;
    for (const order of this.pending.values()) {
      if (order.side === 'buy') reserved += order.amount;
    }
    return this.btc - reserved;
  }

  position(asset: string): bigint {
    return this.qty.get(asset) ?? 0n;
  }

  pendingOrder(asset: string): PendingOrder | undefined {
    return this.pending.get(asset);
  }

  placeBuy(asset: string, spend: bigint, t: number): void {
    this.pending.set(asset, { side: 'buy', amount: spend, t });
  }

  placeSell(asset: string, qty: bigint, t: number): void {
    this.pending.set(asset, { side: 'sell', amount: qty, t });
  }
}
