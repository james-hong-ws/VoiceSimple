# Running the app

From your femr checkout (full docs: `apps/mobile/retail/README.md`).

## Once

1. `pnpm ketchup` (mise toolchain, env checks, `pnpm install`). `HIVE_TOKEN` is optional. The Android Build Tools error doesn't matter for iOS or web.
2. `brew install fswatch` (for `scripts/femr.sh watch`).
3. iOS only: if `xcrun simctl list runtimes` is empty, run `xcodebuild -runFirstLaunch && xcodebuild -downloadPlatform iOS` (~8 GB).

## Log in (staging)

Create a test user (works without VPN):

```bash
ws germinate run user/funded/ca/cash    # funded Cash account + linked bank: e-Transfer, deposit, recurring
```

It prints an email and password. On the iOS Simulator you can also run `pnpm login:app "<email>" "<password>" --ios`. Dev builds also show "Mock Scenarios" on the login screen.

## Option A: mobile app in the browser (fastest loop)

```bash
pnpm nx run mobile-retail:run-rnw    # http://localhost:3400
```

React Native Web build of `apps/mobile/retail` against staging. Good for the overlay, measuring and navigation. Native-only modules (screen reader focus events, `useDictation`, `expo-speech`, native sheets) won't work here.

## Option B: iOS Simulator (needed for the VoiceOver demo)

1. Terminal 1: `pnpm nx run mobile-retail:start` (Metro).
2. Terminal 2: `pnpm nx run mobile-retail:run-ios --simulator='"iPhone 18 Pro"'`
   - Downloads a prebuilt debug app (buildless). First run asks for the Bitrise Access Token (1Password).
3. In the app: Developer Tools → turn off the native tab bar flags (native nav / quick action menu) so the Move tab is a JS view we can measure.

Native build (only once a native dep like `expo-speech` is added):
`KETCHUP_POD_INSTALL=true pnpm ketchup && pnpm nx run mobile-retail:run-native-ios`

## Not our target: the web app

`pnpm dev:web` (http://localhost:3300/app/) runs `apps/web/retail`, the my.wealthsimple.com app. It's plain React and imports no `-mobile` libs, so `voice-guide-mobile` does not load there.

## Troubleshooting

"Unable to load script" = Metro not running; stale JS = `start --reset-cache`; still broken = `pnpm nuke`; buildless download fails = #platform-engineering-oncall. The Expo "shared URI scheme" warning on `start` is harmless.
