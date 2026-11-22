# Family BBL Tracker

A dashboard for following our chosen teams through BBL 2026-27: the ladder, form, a ladder-race chart, the six-o-meter, team stats, records, fixtures and results.

- **Data:** [CricAPI](https://cricketdata.org) free plan (100 calls/day).
- **Updates:** a GitHub Action runs every 2 hours, caches results in `data/cache/`, and rebuilds `site/data/dashboard.json`.
- **Hosting:** GitHub Pages serves `site/`. The page only reads the JSON file, so the API key never reaches the browser.

## One-time setup

1. **Get a free API key** at cricketdata.org.
2. **Add it as a repo secret:** Settings → Secrets and variables → Actions → New repository secret. Name it `CRICAPI_KEY`.
3. **Turn on Pages:** Settings → Pages → Source: **GitHub Actions**.
4. **Set the family's teams** in `config.json` (names are free text; teams must be one of the 8 BBL clubs).
5. Merge to `main`. Then Actions → *Update BBL dashboard* → **Run workflow** for the first run.

## How the API budget is spent

| Call | When | Cost |
|---|---|---|
| `series` search | until the BBL 2026-27 series is found (max once a day) | 1 |
| `series_info` (fixture list) | at most every 12 hours | 1 |
| `match_scorecard` | once per game, ~3.75 h after the start time | 1 (possibly 10 on the free plan) |

A typical match day is under 30 calls. The script reads the quota CricAPI reports back and stops with 15 calls spare. At most 5 scorecards are fetched per run. If a scorecard isn't available, it falls back to `match_info` (scores and result only, no player stats).

If the series search picks the wrong thing, put the series ID in `config.json` → `seriesId`.

## Local commands

```sh
npm test                                   # unit tests (ladder, NRR, results parsing)
CRICAPI_KEY=xxx npm run update             # fetch + rebuild
npm run build                              # rebuild from cache, no API calls
npm run preview                            # fake season for trying out the page
```

## Notes and limits

- **NRR** follows the usual rule (a team bowled out counts as facing its full 20 overs). Rain-reduced games aren't adjusted, so NRR may differ slightly from the official ladder.
- **Finals** (Qualifier, Knockout, Challenger, Final) appear in results but don't count towards the ladder.
- Points default to 2 for a win and 1 for a tie or no result (`config.json` → `points`).
- The CricAPI response format is based on its docs and hasn't yet been checked against live data. Check the first real run's output.
