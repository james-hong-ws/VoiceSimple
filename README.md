# VoiceSimple

Hacksimple accessibility project: talk to a voice agent and it guides you through the Wealthsimple app. It highlights the real button, points an arrow at it, explains it in plain language, and follows along as you move. It never taps anything for you.

- Concept + clickable prototype: https://magic.w10e.com/abhishek.sharma/hacksimple-voice-guide
- Build plan: [docs/plan.md](docs/plan.md)
- Running the app (web + Simulator): [docs/simulator-setup.md](docs/simulator-setup.md)
- AI mode (any flow, guide server): [docs/ai-guide.md](docs/ai-guide.md)

## Layout

```
voice-guide/src/      Source of truth for the mobile lib (synced into femr)
scripts/femr.sh       Sync + setup helpers for front-end-monorepo (femr)
server/               AI guide server (Claude), run on your Mac
docs/                 Plan, setup, notes
```

The app can only load code that lives inside front-end-monorepo (Metro + TS path aliases), so this repo holds the source and `scripts/femr.sh` copies it into `libs/all/voice-guide/mobile/src` in femr.

## Dev loop

```bash
scripts/femr.sh init     # once: generate the lib in femr, then push
scripts/femr.sh watch    # push on every save; Metro hot-reloads the Simulator
scripts/femr.sh mount    # once the overlay exists: mount it in app.tsx
scripts/femr.sh pull     # if you edited inside femr, bring changes back here
scripts/femr.sh status   # femr branch + any drift between copies
```

The script looks for femr at `~/workspace/front-end-monorepo`, `~/front-end-monorepo`, then `~/code/front-end-monorepo`. Set `FEMR=/path/to/front-end-monorepo` to override.

Work in femr on a `hacksimple/*` branch and never merge it: merges to femr main deploy to production. Only new lib files and the one-line `app.tsx` mount should change there.
