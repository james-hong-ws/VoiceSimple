# AI mode

Hand-written plans (`voice-guide/src/plans/`) cover the 4 demo flows. Anything else goes to AI mode, which works for any flow by reading the screen one step at a time.

## How it works

1. You ask, e.g. "move money from savings to chequing". No plan matches, so `useAiGuide` starts.
2. The app lists what's tappable or typeable on the current screen (`collectScreenElements` in `find-target.ts`): label, role, disabled, offscreen. Dollar amounts and long numbers are replaced with `#` first.
3. It POSTs `{goal, screen, elements, history}` to the guide server on your Mac (`server/`, `http://localhost:8787/next-step`).
4. The server asks Claude Haiku 5.5 and returns exactly one of: `point` (an element id plus what to say), `scroll`, `back`, `done`, `refuse`, `unsure`. Structured outputs force that shape.
5. The overlay rings the element. When the screen changes (new route, sheet opens, a button enables), it asks again.

Guardrails, in code on the server (`server/guide-logic.ts`):
- It only points at ids that are on screen; anything else becomes `unsure`.
- Money-moving buttons (Send, Submit, Confirm, Buy, Sell, Withdraw, Transfer, Pay, Deposit) always end with "tap it yourself when you're ready".
- The prompt limits it to app navigation. Money or investing questions get `refuse`.

## Run it

```bash
brew install anthropics/tap/ant
ant auth login                 # once; or export ANTHROPIC_API_KEY
cd server && npm install && npm start
```

Check it with `curl localhost:8787/health`. The server logs every step: goal, screen, decision, latency.

`GUIDE_MODEL=claude-opus-5-5 npm start` swaps the model if Haiku makes poor choices. To use another backend (Bedrock, an internal gateway), change `decide()` in `server/guide-server.ts`; the app doesn't change.

## Limits

- The native header back button and the iOS 26 native tab bar aren't in the React tree. The tab bar gets a synthetic "Move tab" element; the back button is handled with the `back` action (text only, no ring).
- Every step costs a round trip (about a second with Haiku at low effort).
- `localhost` only works from the Simulator. A real device needs your Mac's LAN IP via `setGuideServerUrl`.
