# AI mode

Hand-written plans (`voice-guide/src/plans/`) cover the 4 demo flows. Anything else goes to AI mode, which works for any flow by reading the screen one step at a time.

## How it works

1. You ask, e.g. "move money from savings to chequing". No plan matches, so `useAiGuide` starts.
2. The app lists what's tappable or typeable on the current screen (`collectScreenElements` in `find-target.ts`): label, role, disabled, and where it is if it's offscreen (`up`/`down` to scroll, `left`/`right` to swipe). Dollar amounts and long numbers are replaced with `#` first. Screens you can't see (other tabs, screens under the top of the stack, frozen screens) are skipped. Icon-only buttons are named after their icon ("Person icon"). The native Move tab and back arrow, which aren't in the React tree, are added as synthetic elements.
3. Two requests go to the guide server on your Mac (`server/`, port 8787) at once:
   - `POST /next-step` returns the first step: `point` (an element id plus what to say), `scroll`, `back`, `done`, `refuse` or `unsure`.
   - `POST /plan` returns the whole route as labels (`Move tab > Transfer > From > To > Amount`), about 2 seconds.
4. The overlay rings the element. Every 300ms it finds the element again by label on the live tree and re-measures, so the ring stays on the real button. If it's offscreen, the caption says "Scroll down" or "Swipe left" with an arrow, and the ring appears once it scrolls into view.
5. When you finish the step (the button is gone, the item became selected, or you typed and paused), the app matches the next planned label against the new screen on the phone, which is instant. It only calls `/next-step` again when the plan doesn't fit (sending the remaining plan along).
6. The server caches answers, so repeating a demo run is instant.

Guardrails, in code on the server (`server/guide-logic.ts`):
- It only points at ids that are on screen; anything else becomes `unsure`.
- Final actions (Submit, Confirm, Send money, Buy, Sell, or any money verb on a review/confirm screen) always end with "tap it yourself when you're ready". Menu entries like Transfer on the Move tab don't.
- The prompt limits it to app navigation. Money or investing questions get `refuse`.

## Run it

```bash
cd server && npm install && npm start
```

By default the server goes through the Wealthsimple LLM gateway (LiteLLM), the same one Claude Code uses: it gets your personal proxy token from `ws llm proxy token` and calls the local credential proxy at `127.0.0.1:47817`. Nothing to configure if Claude Code works on your machine.

Check it with `curl localhost:8787/health`. The server logs every step: goal, screen, decision, latency (about 1.2 to 2 seconds per step with Haiku).

- 401 "Got a LiteLLM key instead of the local proxy token": the local proxy is older than your `ws`. Run `ws llm proxy restart`, then restart the server.
- `GUIDE_MODEL=claude-opus-5-5 npm start` swaps the model if Haiku makes poor choices.
- Set `ANTHROPIC_API_KEY` to call the Anthropic API directly instead of the gateway.

## Known routes (start from Home)

`APP_MAP` in `server/guide-logic.ts` lists routes recorded by walking the app with Maestro, with their exact labels: transfer between your own accounts, buy or sell a stock, pay a bill, e-Transfer, add money, documents, and opening a new account or product (credit card, savings, TFSA and so on, through Move > Add account). It also describes Home's two pages, so the AI knows things that aren't on the current screen. Plans copy those labels, so the phone matches each step locally. If you ask from an unrelated screen, the guide brings you Home first, then follows the route. To add a route, start a guide session, walk the flow, and copy the labels from the `settle` lines in the server log.

## Debugging and testing

- In dev builds the app posts what it's doing to the server (`debugLog` in `guide-brain.ts`): `screen changed`, `settle` (the elements it read), `advance` (whether the plan matched on the phone). The server prints these as `app {...}` lines, and prints every element list it got (`on screen: ...`). Turn the element lines off with `GUIDE_LOG_ELEMENTS=0`.
- `maestro/ai-guide-transfer.yaml` drives the transfer flow end to end on the simulator and saves a screenshot per step. See the header for how to run it.

## Limits

- Mint sheets are drawn natively; their React view sits off-screen and `presentationOffset` maps it back. It only works once the sheet has finished opening, so the first read can come back short. "unsure" keeps the guide watching and it looks again when the screen changes.
- The caption is placed where it covers the fewest buttons and never the ringed one, but on a busy screen it still covers something.
- The native back arrow and the iOS 26 native tab bar (Home, Search, Move, Activity) are placed by position, not measured. Whether they're showing comes from the navigation state: pushed screens have a back arrow and no tab bar.
- Buttons that share a label ("Buy" on every row) carry the text of their row or card as context. The ring follows the exact one the AI picked, by context and last position.
- A step the plan didn't foresee still costs a round trip (1 to 2 seconds).
- `localhost` only works from the Simulator. A real device needs your Mac's LAN IP via `setGuideServerUrl`.
