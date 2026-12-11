# 🪶 Feather Frame

**Play it: https://feather-frame.pages.dev** (works best on your phone)

A birding photo game. Snap a bird, and Professor Wren (Claude vision) grades your shot on a rubric. Climb the leaderboard for each species and fill your Fielddex.

Built at [Supabase Builder Day Austin](https://luma.com/supabase-builder-day-austin), 2026-12-10.

## How it works
```
phone camera ──► Cloudflare Pages (static app)
                    │  POST photo
                    ▼
        Supabase Edge Function `grade`
          ├─ Supabase Storage: saves the photo
          ├─ Claude Opus 5.5 vision: IDs species, judges the shot (structured JSON)
          ├─ computes the score deterministically from the rubric
          └─ Postgres: inserts the snap
                    │
        Postgres views (player_scores, species_summary) + Realtime ──► leaderboards
```

## Scoring rubric
| Category | Points | Judged by |
|---|---|---|
| Framing (size in frame, eye in frame, placement) | 0–25 | Claude |
| Clarity (focus on the eye, exposure) | 0–20 | Claude |
| Pose & behavior (perched → facing → flight/singing/feeding) | 0–25 | Claude |
| Flock bonus: 2 birds → 5, 3–4 → 10, 5+ → 15 | 0–15 | code, from bird count |
| Cameo animals: +5 each, +5 if interacting | 0–15 | code, from animal list |
| Style: golden hour +5, natural habitat +5 | 0–10 | code, from flags |
| **Rarity** for your region & season | ×1 / ×1.25 / ×1.5 / ×2 | Claude |
| Photo of a screen, or captive bird | ×0.5 | Claude |
| Drawing / AI / stock image | ×0.1 | Claude |

Your **player score** is the sum of your best snap of each species, so finding new birds beats spamming the same pigeon. 150+ earns a ✨ Golden Snap.

## Layout
- `web/`: the mobile web app (plain HTML/JS, `supabase-js`)
- `supabase/functions/grade/`: the grading Edge Function
- `supabase/migrations/`: schema, views, storage bucket, realtime

## Run your own
```sh
supabase link --project-ref <ref>
supabase db push
supabase secrets set ANTHROPIC_API_KEY=...
supabase functions deploy grade --no-verify-jwt
# set SUPABASE_URL / SUPABASE_KEY in web/app.js, then
wrangler pages deploy web --project-name feather-frame
```
