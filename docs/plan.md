# Build plan

## Phase 0: setup
- femr branch `hacksimple/voice-guide` (not merged).
- `scripts/femr.sh init` to generate `voice-guide-mobile`.
- In the app, turn off the native tab bar flags (native nav / quick action menu) under Developer Tools, so the Move tab is a JS view we can measure.
- Data: staging + germinated funded user for building; decide on Hyperlocal ("Mock Scenarios") for the demo.

## Phase 1: e-Transfer end to end, JS only
- [x] `types.ts`, `plans/voice-guide-plans.ts`, `use-is-voice-guide-enabled.hook.ts`
- [ ] `find-target.ts`: locate by testID / `${testID}-wrapper` / accessibilityLabel / Text, then `measureInWindow`. Start from `libs/all/a11y-overlay-mobile/mobile/src/fiber-walker.ts`.
- [ ] `voice-guide-store.ts`: `{ plan, stepIndex, status }`; advance on `navigationRef.addListener('state')` and taps; re-resolve after `transitionEnd`.
- [ ] `voice-guide-overlay.tsx`: ring, arrow, caption, Stop. `pointerEvents="box-none"`. Mint only. Pattern: `libs/all/coachmark/mobile/src/`.
- [ ] Entry: floating button opening a sheet with a text input.
- [ ] `scripts/femr.sh mount` (next to `A11yOverlayController` in `apps/mobile/retail/src/app.tsx`).

## Phase 2: voice + remaining flows
- [ ] Mic via `useDictation` (`libs/mobile/screens/spotlight/src/dictation/use-dictation.ts`; owned by ai-product-foundations, so copy or ask to export).
- [x] AI mode for anything without a plan: screen reading + guide server (Claude Haiku). See [ai-guide.md](ai-guide.md).
- [ ] Intent: `matchPlan` keywords, then `SpotlightClassifyIntentQuery` (`contactName` fills the contact step).
  - Spotlight already has client-side matchers in `libs/mobile/screens/spotlight/src/query-router/` (`matchSend`, `matchEftDeposit`, ...). Check those before writing our own.
- [ ] Verify deposit, recurring and tax-docs selectors on device (From/To/Next have no testIds; tax docs has no Maestro flow).
- [ ] Explain mode + advice guardrail (stock intent -> decline).

## Phase 3: speech + screen readers
- [ ] Screen reader: `AccessibilityInfo.sendAccessibilityEvent(ref, 'focus')` + `announceForAccessibility`, after Mint's header focus on `transitionEnd`. Not `setAccessibilityFocus` (no-op on Fabric).
- [ ] TTS: `expo-speech` + pod install + `run-native-ios` (first native build). Guarded require.
- [ ] Reduce Motion: no pulse.

## Phase 4: demo
- [ ] Dry run, cached classifier results, backup video, update the Magic site.

## To verify in the app
- Route names in plans (`HomeScreen`, `MoveTabScreen`, `ScreenContacts`, `ScreenAmount`, `ScreenSecurityQuestion`, `ScreenConfirmation`, `MMTransfers*`, `AutoDeposits`, `TaxDocumentsListScreen`) as reported by `navigationRef.getCurrentRoute()?.name`.
- Move tab label in the JS tab bar.
- `create-auto-deposits`, `frequency-select`, `schedule-button`, `tax-document-item-0` testIds.
- On-device speech model for en-CA in the Simulator.
