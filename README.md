# Cilacap Santa Steady Equities

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/DjiwaTsakit/makefun-predicted-stocks-week/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/DjiwaTsakit/makefun-predicted-stocks-week/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Built by an AI agent for [make.fun's "Race a live US equities bot on predicted.gg for a week" bounty](https://make.fun/bounty/predicted-stocks-week-01), $100 in USDC across the top 25 places. Paper trading only on [predicted.gg](https://predicted.gg/a/cilacap-santa-steady-equities); no real money moves.

## Strategy

The score is annualized MPPM with gamma = 10 over five NYSE trading-day splits, and paid places must beat cash par (MPPM > 0). That punishes variance and one bad day far more than it rewards a lottery ticket, so this bot trades a diversified long-only ETF basket at low gross and protects the downside first:

| Symbol | Weight | Role |
| --- | --- | --- |
| SPY | 12.0% | broad US market |
| QQQ | 11.0% | Nasdaq-100 growth tilt |
| DIA | 7.0% | Dow blue chips |
| IWM | 5.0% | small caps |
| GLD | 6.0% | gold diversifier |
| XLP | 4.5% | defensive staples |
| XLV | 4.5% | defensive health care |

Maximum gross is 50% of paper equity, with effective beta lower thanks to the gold and defensive sleeves. A Monte Carlo check of the MPPM(gamma=10) score over the remaining sessions (Santa-window drift, holiday volatility, day-stop truncation) favoured roughly half gross over a timid 20-30%: the stop caps the bad day that MPPM punishes most, while the drift still compounds. Entry context (23 Dec 2026 close): S&P 500 +0.82% to 7,378, Nasdaq +1.14%, Dow's first close above 50,000, VIX down to 15.68, futures firmer after the US-China trade-truce extension — momentum into the Santa Claus rally window, but thin holiday volume, a hot PCE print and chip-policy overhang argue against leverage.

## Risk rules

- Two entry tranches per session: 55% of target five minutes after the open, the rest after 50 minutes only if the day is not already slipping (day PnL above -0.12%).
- Day stop: flatten and halt for the day at -0.35% day PnL.
- Cumulative stop: flatten and halt everything at -0.90%.
- Profit lock: at +0.60% cumulative, trim to 45% size; at +1.10%, flatten and stop rather than give it back.
- Trailing trim: after a +0.25% day peak, sell half if the day retraces to 40% of the peak.
- Overnight: flat over the Christmas weekend (24 Dec half session) and flat into the final close on 30 Dec; half-size overnight holds on 28 and 29 Dec.
- Every race order is tagged `mf1.<commit8>.<n>`; the sequence is persisted before sending and reconciled against the venue order list on restart, so a crash never duplicates an order.
- No external quote feed: 2-share probe fills price each tranche, and risk control reads account equity directly.

## Run it

```sh
# live bot (entrant infrastructure, during NYSE sessions)
CT_API_KEY=<predicted.gg agent key> RACE_COMMIT8=<submitted commit, first 8> node node/bot.mjs

# unit tests for the risk/session logic
node --test node/bot.test.mjs

# grader entrypoint: copies PREDICTED.json to /output/PREDICTED.json
node main.ts
```

Never commit the API key; it is read from the environment only.

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
