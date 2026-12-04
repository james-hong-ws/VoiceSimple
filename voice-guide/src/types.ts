export type PropMatcher =
  | string
  | number
  | boolean
  | null
  | { truthy: true }
  | { falsy: true }
  | { matches: string };

export type FiberQuery = {
  testID?: string;
  label?: string;
  text?: string;
  component?: string;
  props?: Record<string, PropMatcher>;
  within?: FiberQuery;
};

export type NativeTabTarget = { nativeTab: number; tabCount: number };

export type GuideTarget = FiberQuery | NativeTabTarget;

export type GuideTargetSpec = GuideTarget & {
  say?: string;
  requireEnabled?: boolean;
};

export type GuideStep = {
  screen: string;
  targets: GuideTargetSpec[];
  say: string;
  activeWhen?: FiberQuery[];
  doneWhen?: FiberQuery[];
  doneOnceSeen?: FiberQuery[];
  sensitive?: boolean;
  contactStep?: boolean;
};

export type GuidePlan = {
  id: 'send-money' | 'deposit' | 'recurring-deposit' | 'tax-documents';
  title: string;
  keywords: string[];
  intro: string;
  outro: string;
  entryDeepLink?: string;
  steps: GuideStep[];
};

export type GuideVariables = {
  contact?: string;
};

export type GuideRoute = { key: string; name: string };

export type GuideNavigationRef = {
  getCurrentRoute: () => GuideRoute | undefined;
  addListener: (type: 'state', callback: () => void) => () => void;
  /** React Navigation's ref has this; AI mode uses it to point at the native back arrow. */
  canGoBack?: () => boolean;
  /** React Navigation's ref has this; tells AI mode if the tab bar and back arrow are showing. */
  getRootState?: () => unknown;
};

export const ANY_SCREEN = '*';
