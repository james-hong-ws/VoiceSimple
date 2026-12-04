# Voice Guide: spoken, tap-by-tap help in the Wealthsimple app (Hacksimple)

## What it does

You say or type what you want ("send money to my mom", "add money from my bank"). The Voice Guide then walks you through the real app, one tap at a time:

- An amber ring and an arrow mark the real button to press.
- A caption explains what the button does and why. It is also read aloud when VoiceOver is on.
- The guide watches what you tap and moves to the next step. It also handles bottom sheets, modals, scrolling and the keyboard.
- **It never taps anything for you.** It stops at the final confirm button (Submit / Send money) and says so.

The aim is **muscle memory**. Users learn where things live, so they can do it alone next time.

## Showcase flows (tested end to end in the iOS Simulator on the mock Happy Path user)

| Flow | Steps | Path |
|---|---|---|
| Deposit from your bank | 10 | Move → Add money → From → your bank → To → account → Next → amount → Next → **Submit** (stops) |
| Send an e-Transfer | 12 | Move → e-Transfer → contact, or New → email → name → Next → amount → Next → security question → answer → Next → **Send money** (stops) |
| Recurring deposit | 16 | Move → (scroll hint) Recurring transfers → Create → Add money → From → bank → To → account → Next → amount → schedule → Frequency → pick → close → Next → **Submit** (stops) |

A fourth plan, tax documents, also exists. It currently opens the tax page through a deep link instead of guiding you there, and it is not part of the demo.

## AI mode: any other request

Requests that don't match a built-in flow go to AI mode. It reads the current screen, asks Claude through the Wealthsimple LLM gateway for the route, and rings one control at a time. Setup and details are in `docs/ai-guide.md`.

## How it works

- **The overlay** (`voice-guide-overlay.tsx`) is mounted once in `app.tsx`. On iOS it renders inside `FullWindowOverlay`, so it draws above native modals and sheets. `unstable_accessibilityContainerViewIsModal={false}` keeps the app visible to VoiceOver.
- **Plans** (`plans/voice-guide-plans.ts`) are lists of steps. Each step has:
  - a screen (route name)
  - one or more targets, each matched by testID, accessibility label, visible text, component name or props, optionally only inside another element (`within`)
  - the text to say
  - optional conditions: `activeWhen`, `doneWhen` and `doneOnceSeen`. These let one screen hold several steps, for example "open the From sheet" followed by "pick a bank row".
- **Finding the button** (`find-target.ts`) walks the React fiber tree under the focused route, finds the matching element and measures it.
  - Positions inside native sheets and modals are corrected using the presented container.
  - The native iOS tab bar can't be measured, so its tab positions are computed.
  - If the target exists but is off-screen, the guide says which way to scroll.
- **The session** (`use-guide-session.hook.ts`) checks every 600 ms and on each navigation change. It picks the current step, updates the ring, and announces the step when the screen reader is on.
- **Voice** (`use-voice-input.hook.ts`) uses `expo-speech-recognition`, which is already in the app for Spotlight dictation. It is loaded with a guarded `require`, so builds without the native module just hide the mic.
- **Feature flag:** the guide is on in `__DEV__`, or with `useInDevelopment({ featureName: 'voice-guide' })`.

## Where the code lives

- Source of truth: `VoiceSimple/voice-guide/src`.
- It is synced into front-end-monorepo at `libs/all/voice-guide/mobile` (`@wealthsimple/voice-guide-mobile`) with `scripts/femr.sh push`.
- `scripts/femr.sh mount` adds the overlay to `apps/mobile/retail/src/app.tsx`.

## How to try it

1. Start Metro and the iOS dev client (see `docs/simulator-setup.md`).
2. Log in → Mock Scenarios → Default (Happy Path) → Start scenario.
3. Tap the round voice button (bottom right). Pick a suggestion, type a request, or tap **Tap to speak**.
4. Follow the ring.

**AI mode:** run `cd server && npm install && npm start`, then ask for something that isn't a built-in flow. See `docs/ai-guide.md`.

**Simulator mic:**
- Turn on Settings → General → Keyboard → Enable Dictation in the Simulator.
- Choose your Mac microphone under Simulator → I/O → Audio Input.
- If recognition still fails, typing works the same way.

**Automated replays:** `scripts/maestro.sh test maestro/deposit-full.yaml`. The same works for `send-full.yaml` and `recurring-all.yaml`, and each saves a screenshot per step. Rows inside native sheets are tapped by screen position, because Maestro can't see into them.

## Known limits

- Tax documents jumps straight to the page by deep link instead of guiding you there.
- Hot reload in the middle of a transfer flow resets that flow's state and shows "from and to must be defined". Reload the app (⌘R) and log in again before a demo.
- Speech recognition in the Simulator is unreliable. It works best on a real device.
- About 8 lint findings are still open: `Dimensions.get` should be `useMintWindowSize`, plus some type assertions and a barrel file. Not for merge: this is a hackathon branch.

## Safety

- The guide only reads the UI tree and draws on top of it. It never calls `onPress`, never navigates for you, and never submits anything.
- Sensitive steps are marked in the plans and always end with "I won't do it for you".
