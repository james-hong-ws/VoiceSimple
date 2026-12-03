# Running the app in the iOS Simulator

From `~/workspace/front-end-monorepo` (full docs: `apps/mobile/retail/README.md`).

1. `pnpm ketchup` (mise toolchain, env checks, `pnpm install`). `HIVE_TOKEN` is optional.
2. Terminal 1: `pnpm nx run mobile-retail:start` (Metro).
3. Terminal 2: `pnpm nx run mobile-retail:run-ios --simulator='"iPhone 18 Pro"'`
   - Downloads a prebuilt debug app (buildless). First run asks for the Bitrise Access Token (1Password).
4. Log in:
   - Mock: "Mock Scenarios" on the login screen (no VPN).
   - Staging (VPN): `ws germinate story wstrade/funded_trade_and_crypto`, then `pnpm login:app "<email>" "<password>" --ios`.

Native build (only once a native dep like `expo-speech` is added):
`KETCHUP_POD_INSTALL=true pnpm ketchup && pnpm nx run mobile-retail:run-native-ios`

Troubleshooting: "Unable to load script" = Metro not running; stale JS = `start --reset-cache`; still broken = `pnpm nuke`; buildless download fails = #platform-engineering-oncall.
