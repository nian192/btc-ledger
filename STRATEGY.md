# BTC Ledger: Trade 14 Assets, Keep the Most BTC

## How the bot decides

The bot is a selective trend follower, one decision per candle line. It keeps
its own shadow ledger from the lines alone — it never sees a balance — and
sizes every order against the balances the replay will actually see.

**Trend.** Per asset it tracks a fast EMA (6 closes, 1.5 hours) and a slow
EMA (24 closes, 6 hours) over closes, plus the 12-line (3-hour) and 48-line
(12-hour) log returns.

**Buy.** All of these must hold on the asset's line: the fast average is
above the slow one; the 12-line return is above 1.6% (3% to re-enter after
an exit); the 48-line return is above zero when there is one; the market as
a whole (the mean 12-line return across the three assets) is not falling;
and the signal has held for two of the asset's lines in a row. Size is 25%
of total holdings for ETH and SOL, 20% for the more volatile RAY, each
floored to what the shadow BTC balance can actually spend after reserving
the spend of buys still waiting to fill. At least four steps of quiet pass
between trades on one asset, and no order is opened in the last two steps.

**Sell.** A position is sold whole when the fast average drops under the
slow one while the 12-line return has turned negative. A sell asking for
more than the position holds closes it, so a shrunken position can always
be closed.

**Why so strict.** The fee is 0.3% a trade, so a round trip costs 0.6%
against 15-minute moves of a few tenths of a percent: weak signals lose on
average. The bot would rather miss a move than churn. It holds no view
beyond the trend facts above; there is no fitted price target, no network
access, no randomness, and no state carried between runs. The same lines
always give the same answers.

## Backtest (dev window, 2026-12-01T00:15Z–2026-12-04T00:00Z, 288 steps)

Replayed with the house engine's exact arithmetic, and again with the kit's
own `grade-local`:

| Entry | Score (pBTC) | Final BTC (pBTC) | Worst drawdown | Trades |
| --- | --- | --- | --- | --- |
| This bot | 1,022,197,695,428 | 1,036,872,652,897 | 1.4153% | 5 |
| Hold baseline | 1,000,000,000,000 | 1,000,000,000,000 | 0% | 0 |
| Momentum baseline | 620,892,344,722 | 787,967,223,127 | 21.2032% | 440 |

The bot also held up on stress checks the author ran before submitting:
rolling 96- and 144-step sub-windows of the dev data, the dev window run
backwards (a steady downtrend), and 200 return-shuffled paths. On those it
never scored below 0.96 of the starting BTC and always filled at least one
trade, while a buy-and-hold entry fell to 0.84 on the reversed window. The
final window is recorded after entries close, so none of this proves the
final score; it only shows the bot does not depend on the dev window rising.
