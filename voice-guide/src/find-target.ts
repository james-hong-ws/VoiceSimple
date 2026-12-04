import { Dimensions, findNodeHandle, Platform, UIManager } from 'react-native';
import type {
  FiberQuery,
  GuideTargetSpec,
  NativeTabTarget,
  PropMatcher,
} from './types';

export type TargetRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type FoundTarget = {
  rect: TargetRect;
  hostInstance: unknown;
  target: GuideTargetSpec;
};

export type Fiber = {
  tag?: number;
  type?: unknown;
  child: Fiber | null;
  sibling: Fiber | null;
  return: Fiber | null;
  stateNode: unknown;
  memoizedProps: Record<string, unknown> | null | undefined;
};

const HOST_COMPONENT_TAG = 5;
const MAX_PRESSABLE_HOPS = 8;
const MAX_DISABLED_HOPS = 6;
const MAX_HOST_NODES = 12;
const OVERLAY_TEST_ID = 'voice-guide-overlay';
const NATIVE_TAB_ITEM_WIDTH = 62.5;
const NATIVE_TAB_ITEM_HEIGHT = 50;
const NATIVE_TAB_CENTER_FROM_BOTTOM = 52;
const NATIVE_TAB_MIN_IOS = 26;
const SHEET_HOSTS = new Set(['NativeSheetView', 'RNSModalScreen']);
const NON_MODAL_PRESENTATIONS = new Set([
  'push',
  'containedModal',
  'containedTransparentModal',
]);

const isFiber = (value: unknown): value is Fiber =>
  typeof value === 'object' &&
  value !== null &&
  'child' in value &&
  'return' in value;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const getRootFiber = (instance: unknown): Fiber | null => {
  if (!isRecord(instance)) return null;
  const handle = instance['__internalInstanceHandle'];
  if (!isFiber(handle)) return null;
  let current = handle;
  while (current.return) current = current.return;
  return current;
};

const textOf = (children: unknown): string => {
  if (typeof children === 'string' || typeof children === 'number')
    return String(children);
  if (Array.isArray(children)) return children.map(textOf).join('');
  return '';
};

const normalize = (value: string) => value.trim().toLowerCase();

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const hasWord = (haystack: string, needle: string) =>
  new RegExp(`(^|\\W)${escapeRegExp(normalize(needle))}($|\\W)`).test(
    normalize(haystack),
  );

const typeName = (type: unknown): string | undefined => {
  if (typeof type === 'function') {
    const fn = type as { displayName?: string; name?: string };
    return fn.displayName ?? fn.name;
  }
  if (isRecord(type)) {
    if (typeof type['displayName'] === 'string') return type['displayName'];
    return typeName(type['render']) ?? typeName(type['type']);
  }
  return undefined;
};

const propMatches = (value: unknown, matcher: PropMatcher): boolean => {
  if (isRecord(matcher)) {
    if ('truthy' in matcher) return Boolean(value);
    if ('falsy' in matcher) return !value;
    if ('matches' in matcher)
      return (
        typeof value === 'string' &&
        new RegExp(matcher.matches, 'i').test(value)
      );
  }
  return value === matcher;
};

const matchesQuery = (fiber: Fiber, query: FiberQuery): boolean => {
  const props = fiber.memoizedProps;
  if (!props || typeof props !== 'object') return false;
  if (query.testID !== undefined) {
    const ok =
      props['testID'] === query.testID ||
      props['testID'] === `${query.testID}-wrapper` ||
      props['testId'] === query.testID;
    if (!ok) return false;
  }
  if (query.label !== undefined) {
    const label = props['accessibilityLabel'];
    if (typeof label !== 'string' || !hasWord(label, query.label)) return false;
  }
  if (query.text !== undefined) {
    if (normalize(textOf(props['children'])) !== normalize(query.text))
      return false;
  }
  if (query.component !== undefined && typeName(fiber.type) !== query.component)
    return false;
  if (query.props) {
    for (const [key, matcher] of Object.entries(query.props)) {
      if (!propMatches(props[key], matcher)) return false;
    }
  }
  return (
    query.testID !== undefined ||
    query.label !== undefined ||
    query.text !== undefined ||
    query.component !== undefined ||
    query.props !== undefined
  );
};

const walkSubtree = (
  root: Fiber,
  visit: (fiber: Fiber) => boolean | void,
): void => {
  const stack: Fiber[] = root.child ? [root.child] : [];
  while (stack.length > 0) {
    const fiber = stack.pop();
    if (!fiber) continue;
    if (fiber.sibling) stack.push(fiber.sibling);
    if (visit(fiber) === false) continue;
    if (fiber.child) stack.push(fiber.child);
  }
};

export const queryFibers = (root: Fiber, query: FiberQuery): Fiber[] => {
  const roots = query.within ? queryFibers(root, query.within) : [root];
  const { within: _within, ...rest } = query;
  const found: Fiber[] = [];
  for (const scope of roots) {
    walkSubtree(scope, (fiber) => {
      if (fiber.memoizedProps?.['testID'] === OVERLAY_TEST_ID) return false;
      if (matchesQuery(fiber, rest)) {
        found.push(fiber);
        return false;
      }
      return undefined;
    });
  }
  return found;
};

export const anyExists = (
  root: Fiber,
  queries: FiberQuery[] | undefined,
): boolean =>
  (queries ?? []).some((query) => queryFibers(root, query).length > 0);

export const findRouteSubtree = (
  root: Fiber,
  routeKey: string | undefined,
): Fiber | null => {
  if (!routeKey) return null;
  let found: Fiber | null = null;
  walkSubtree(root, (fiber) => {
    if (found) return false;
    const value = fiber.memoizedProps?.['value'];
    if (
      isRecord(value) &&
      value['key'] === routeKey &&
      typeof value['name'] === 'string'
    ) {
      found = fiber;
      return false;
    }
    return undefined;
  });
  return found;
};

const toPressable = (fiber: Fiber): Fiber => {
  let current: Fiber | null = fiber;
  for (let hop = 0; current && hop < MAX_PRESSABLE_HOPS; hop++) {
    const props = current.memoizedProps ?? {};
    if (
      typeof props['onPress'] === 'function' ||
      props['accessibilityRole'] === 'button'
    ) {
      return current;
    }
    current = current.return;
  }
  return fiber;
};

const isDisabled = (fiber: Fiber): boolean => {
  let current: Fiber | null = fiber;
  for (let hop = 0; current && hop < MAX_DISABLED_HOPS; hop++) {
    const props = current.memoizedProps ?? {};
    const a11y = props['accessibilityState'];
    if (
      props['state'] === 'inactive' ||
      props['disabled'] === true ||
      (isRecord(a11y) && a11y['disabled'] === true)
    ) {
      return true;
    }
    current = current.return;
  }
  return false;
};

const topLevelHostNodes = (fiber: Fiber): unknown[] => {
  if (fiber.tag === HOST_COMPONENT_TAG && fiber.stateNode != null)
    return [fiber.stateNode];
  const nodes: unknown[] = [];
  const stack: Fiber[] = fiber.child ? [fiber.child] : [];
  while (stack.length > 0 && nodes.length < MAX_HOST_NODES) {
    const current = stack.pop();
    if (!current) continue;
    if (current.sibling) stack.push(current.sibling);
    if (current.tag === HOST_COMPONENT_TAG && current.stateNode != null) {
      nodes.push(current.stateNode);
      continue;
    }
    if (current.child) stack.push(current.child);
  }
  return nodes;
};

const publicInstanceOf = (stateNode: unknown): unknown => {
  if (isRecord(stateNode) && isRecord(stateNode['canonical'])) {
    return stateNode['canonical']['publicInstance'] ?? stateNode;
  }
  return stateNode;
};

type MeasureInWindow = (
  cb: (x: number, y: number, w: number, h: number) => void,
) => void;

const hasMeasureInWindow = (
  value: unknown,
): value is { measureInWindow: MeasureInWindow } =>
  isRecord(value) && typeof value['measureInWindow'] === 'function';

const MEASURE_TIMEOUT_MS = 300;

// A view that has unmounted never calls back, so give up after a moment
// instead of leaving a ring on a stale position.
const measure = (stateNode: unknown): Promise<TargetRect | null> =>
  new Promise((resolve) => {
    setTimeout(() => resolve(null), MEASURE_TIMEOUT_MS);
    try {
      const instance = publicInstanceOf(stateNode);
      if (hasMeasureInWindow(instance)) {
        instance.measureInWindow((x, y, width, height) =>
          resolve({ x, y, width, height }),
        );
        return;
      }
      const tag = findNodeHandle(
        instance as Parameters<typeof findNodeHandle>[0],
      );
      if (tag == null) {
        resolve(null);
        return;
      }
      UIManager.measure(tag, (_x, _y, width, height, pageX, pageY) =>
        resolve({ x: pageX, y: pageY, width, height }),
      );
    } catch {
      resolve(null);
    }
  });

const isOnScreen = (rect: TargetRect): boolean => {
  const { width, height } = Dimensions.get('window');
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x < width &&
    rect.y < height &&
    rect.x + rect.width > 0 &&
    rect.y + rect.height > 0
  );
};

const nativeTabRect = (target: NativeTabTarget): TargetRect | null => {
  if (
    Platform.OS !== 'ios' ||
    Number.parseInt(String(Platform.Version), 10) < NATIVE_TAB_MIN_IOS
  ) {
    return null;
  }
  const { width, height } = Dimensions.get('window');
  const contentLeft = (width - NATIVE_TAB_ITEM_WIDTH * target.tabCount) / 2;
  return {
    x: contentLeft + NATIVE_TAB_ITEM_WIDTH * target.nativeTab,
    y: height - NATIVE_TAB_CENTER_FROM_BOTTOM - NATIVE_TAB_ITEM_HEIGHT / 2,
    width: NATIVE_TAB_ITEM_WIDTH,
    height: NATIVE_TAB_ITEM_HEIGHT,
  };
};

const isPresentedContainer = (fiber: Fiber): boolean => {
  if (fiber.tag !== HOST_COMPONENT_TAG || typeof fiber.type !== 'string')
    return false;
  if (SHEET_HOSTS.has(fiber.type)) return true;
  if (fiber.type !== 'RNSScreen') return false;
  const presentation = fiber.memoizedProps?.['stackPresentation'];
  return (
    typeof presentation === 'string' &&
    !NON_MODAL_PRESENTATIONS.has(presentation)
  );
};

const nearestPresentedContainer = (fiber: Fiber): Fiber | null => {
  let current = fiber.return;
  while (current) {
    if (isPresentedContainer(current)) return current;
    current = current.return;
  }
  return null;
};

type Offset = { dx: number; dy: number };

const presentationOffset = async (fiber: Fiber): Promise<Offset> => {
  const container = nearestPresentedContainer(fiber);
  if (!container) return { dx: 0, dy: 0 };
  const rect = await measure(container.stateNode);
  if (!rect) return { dx: 0, dy: 0 };
  const { width, height } = Dimensions.get('window');
  const dx = (width - rect.width) / 2 - rect.x;
  const dy =
    rect.height >= height - 1 ? -rect.y : height - rect.height - rect.y;
  return { dx, dy };
};

const firstVisible = async (
  fibers: Fiber[],
  target: GuideTargetSpec,
): Promise<FoundTarget | null> => {
  for (const fiber of [...fibers].reverse()) {
    let best: FoundTarget | null = null;
    const offset = await presentationOffset(fiber);
    const hosts = topLevelHostNodes(fiber);
    for (const node of hosts) {
      const measured = await measure(node);
      if (!measured) continue;
      const rect = {
        ...measured,
        x: measured.x + offset.dx,
        y: measured.y + offset.dy,
      };
      if (!isOnScreen(rect)) continue;
      if (
        !best ||
        rect.width * rect.height > best.rect.width * best.rect.height
      ) {
        best = { rect, hostInstance: publicInstanceOf(node), target };
      }
    }
    if (best) return best;
  }
  return null;
};

const candidates = (
  root: Fiber,
  target: GuideTargetSpec & FiberQuery,
): Fiber[] =>
  queryFibers(root, target)
    .map((fiber) => (target.text !== undefined ? toPressable(fiber) : fiber))
    .filter((fiber) => !(target.requireEnabled && isDisabled(fiber)));

export const findTarget = async (
  root: Fiber,
  scoped: Fiber | null,
  targets: GuideTargetSpec[],
): Promise<FoundTarget | null> => {
  for (const target of targets) {
    if ('nativeTab' in target) {
      const rect = nativeTabRect(target);
      if (rect) return { rect, hostInstance: undefined, target };
      continue;
    }
    if (scoped) {
      const hit = await firstVisible(candidates(scoped, target), target);
      if (hit) return hit;
    }
    const hit = await firstVisible(candidates(root, target), target);
    if (hit) return hit;
  }
  return null;
};

export type ScrollHint = 'up' | 'down';

export const findScrollHint = async (
  root: Fiber,
  scoped: Fiber | null,
  targets: GuideTargetSpec[],
): Promise<ScrollHint | null> => {
  const { height } = Dimensions.get('window');
  for (const target of targets) {
    if ('nativeTab' in target) continue;
    for (const fiber of candidates(scoped ?? root, target)) {
      const offset = await presentationOffset(fiber);
      for (const node of topLevelHostNodes(fiber)) {
        const measured = await measure(node);
        if (!measured || measured.width <= 0 || measured.height <= 0) continue;
        const y = measured.y + offset.dy;
        if (y >= height) return 'down';
        if (y + measured.height <= 0) return 'up';
      }
    }
  }
  return null;
};

// ---------------------------------------------------------------------------
// Screen reading for AI mode: list what the user can tap or type on the current
// screen, so the guide brain can pick the next step for any flow.

/** Where an element sits when it isn't on screen: scroll up/down, or swipe to it. */
export type OffscreenHint = ScrollHint | 'left' | 'right';

/** Identifies an element across renders, so we can find it again on fresh fibers. */
export type ElementKey = {
  label: string;
  role: string;
  testID: string | null;
  /** Text around it (its row, card or section) when other buttons share the label. */
  context: string;
};

export type ScreenElement = {
  id: string;
  key: ElementKey;
  label: string;
  role: string;
  disabled: boolean;
  selected: boolean;
  /** Text fields only: whatever has been typed so far (kept on the phone). */
  value: string | null;
  /** Inside a modal screen or sheet, where the tab bar is hidden. */
  presented: boolean;
  offscreen: OffscreenHint | null;
  rect: TargetRect | null;
  hostInstance: unknown;
  /** Elements outside the React tree (native tab bar, native back arrow) sit at a fixed spot. */
  fixedRect?: () => TargetRect | null;
};

export type LocatedElement = Pick<
  ScreenElement,
  'rect' | 'hostInstance' | 'offscreen' | 'disabled' | 'selected' | 'value'
>;

type Candidate = { fiber: Fiber; isInput: boolean };

const MAX_CANDIDATES = 200;
const MAX_ELEMENTS = 80;
const MAX_LABEL_LENGTH = 80;
const TEXT_FIELD_ROLE = 'text field';
const OFFSCREEN_COMPONENT_TAG = 22;
const ICON_TYPE = /icon/i;
const BACK_LABEL = /\b(back|close|cancel|dismiss)\b|arrow left|chevron left/i;
const BACK_BUTTON_SIZE = 44;
const BACK_BUTTON_LEFT = 8;

// Keep balances and account numbers on the phone: long digit runs and dollar
// amounts become "#" before anything is sent off-device.
// Icon fonts draw glyphs from the private-use area; they read as "" to people.
const INVISIBLE = /[\uE000-\uF8FF\u200B-\u200F\uFEFF]/g;

const redact = (value: string) =>
  value.replace(/\$\s?[\d,.]+|\d[\d,.\s]{2,}\d/g, '#');

const flatStyle = (style: unknown): Record<string, unknown> => {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatStyle));
  return isRecord(style) ? style : {};
};

// Screens the user can't see stay mounted: tabs they aren't on, screens under
// the top of a stack, frozen screens. They still measure as if on screen, which
// is how a ring ends up over the wrong thing, so skip their whole subtree.
// (Not pointerEvents="none": Mint's native sheet sets it on its React host.)
const hidesSubtree = (fiber: Fiber): boolean => {
  const props = fiber.memoizedProps;
  if (fiber.tag === OFFSCREEN_COMPONENT_TAG) {
    return isRecord(props) && props['mode'] === 'hidden';
  }
  if (!props) return false;
  if (
    props['accessibilityElementsHidden'] === true ||
    props['aria-hidden'] === true ||
    props['importantForAccessibility'] === 'no-hide-descendants'
  ) {
    return true;
  }
  if (fiber.type === 'RNSScreen' && props['activityState'] === 0) return true;
  return flatStyle(props['style'])['display'] === 'none';
};

const deepText = (fiber: Fiber): string => {
  const parts: string[] = [];
  const own = textOf(fiber.memoizedProps?.['children']);
  if (own) parts.push(own);
  walkSubtree(fiber, (child) => {
    const text = textOf(child.memoizedProps?.['children']).trim();
    if (text && parts[parts.length - 1] !== text) parts.push(text);
    return undefined;
  });
  return parts.join(' ');
};

// Icon-only buttons (an X, a back chevron, the profile avatar) have no text:
// name them after the icon so the guide can still point at them.
const iconName = (fiber: Fiber): string => {
  let found = '';
  walkSubtree(fiber, (child) => {
    if (found) return false;
    const name = child.memoizedProps?.['name'];
    if (
      typeof name === 'string' &&
      ICON_TYPE.test(typeName(child.type) ?? '')
    ) {
      found = name;
      return false;
    }
    return undefined;
  });
  if (!found) return '';
  const words = found
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .toLowerCase();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} icon`;
};

const stringProp = (props: Record<string, unknown>, key: string) => {
  const value = props[key];
  return typeof value === 'string' ? value.trim() : '';
};

const testIdOf = (fiber: Fiber): string | null => {
  const props = fiber.memoizedProps ?? {};
  return stringProp(props, 'testID') || stringProp(props, 'testId') || null;
};

// Labels and "wraps other pressables" are cached per props object: React
// makes a new one whenever that part of the screen re-renders, so the cache
// stays correct while sparing the 2 scans a tick from re-walking every button.
const labelCache = new WeakMap<object, string>();
const wrapsCache = new WeakMap<object, boolean>();

const labelFor = (candidate: Candidate): string => {
  const props = candidate.fiber.memoizedProps;
  if (!props) return computeLabel(candidate);
  const cached = labelCache.get(props);
  if (cached !== undefined) return cached;
  const label = computeLabel(candidate);
  labelCache.set(props, label);
  return label;
};

const computeLabel = ({ fiber, isInput }: Candidate): string => {
  const props = fiber.memoizedProps ?? {};
  let label =
    stringProp(props, 'accessibilityLabel') || stringProp(props, 'aria-label');
  if (!label && isInput) {
    label = stringProp(props, 'label') || stringProp(props, 'placeholder');
  }
  if (!label) label = deepText(fiber).replace(INVISIBLE, '').trim();
  if (!label) label = iconName(fiber);
  if (!label) label = (testIdOf(fiber) ?? '').replace(/[-_:]+/g, ' ').trim();
  return redact(label.replace(/\s+/g, ' ').trim()).slice(0, MAX_LABEL_LENGTH);
};

const roleFor = ({ fiber, isInput }: Candidate): string => {
  if (isInput) return TEXT_FIELD_ROLE;
  const role = fiber.memoizedProps?.['accessibilityRole'];
  return typeof role === 'string' && role !== 'none' ? role : 'button';
};

const isSelected = (fiber: Fiber): boolean => {
  const a11y = fiber.memoizedProps?.['accessibilityState'];
  if (!isRecord(a11y)) return false;
  return a11y['selected'] === true || a11y['checked'] === true;
};

const valueOf = ({ fiber, isInput }: Candidate): string | null => {
  if (!isInput) return null;
  const value = fiber.memoizedProps?.['value'];
  return typeof value === 'string' ? value : null;
};

const isInteractive = (props: Record<string, unknown>) =>
  typeof props['onPress'] === 'function' ||
  typeof props['onChangeText'] === 'function';

// A pressable that wraps other pressables (a sheet's dismiss-on-tap backdrop,
// a card around its own buttons) is a container, not the thing to tap.
const wrapsInteractive = (fiber: Fiber): boolean => {
  const props = fiber.memoizedProps;
  const cached = props ? wrapsCache.get(props) : undefined;
  if (cached !== undefined) return cached;
  const found = scanForInteractive(fiber);
  if (props) wrapsCache.set(props, found);
  return found;
};

const scanForInteractive = (fiber: Fiber): boolean => {
  let found = false;
  walkSubtree(fiber, (child) => {
    if (found) return false;
    if (child.memoizedProps && isInteractive(child.memoizedProps)) {
      found = true;
      return false;
    }
    return undefined;
  });
  return found;
};

const walkCandidates = (scope: Fiber, skipHidden: boolean): Candidate[] => {
  const found: Candidate[] = [];
  walkSubtree(scope, (fiber) => {
    if (found.length >= MAX_CANDIDATES) return false;
    if (skipHidden && hidesSubtree(fiber)) return false;
    const props = fiber.memoizedProps;
    if (!props) return undefined;
    if (props['testID'] === OVERLAY_TEST_ID) return false;
    if (typeof props['onChangeText'] === 'function') {
      found.push({ fiber, isInput: true });
      return false;
    }
    if (typeof props['onPress'] === 'function') {
      if (wrapsInteractive(fiber)) return undefined;
      found.push({ fiber, isInput: false });
      return false;
    }
    return undefined;
  });
  return found;
};

// Outermost pressable or text input wins; we don't descend into it. If the
// hidden-screen filter leaves nothing (an app wrapper we didn't expect), fall
// back to everything rather than going blind.
const findCandidates = (scope: Fiber): Candidate[] => {
  const visible = walkCandidates(scope, true);
  return visible.length > 0 ? visible : walkCandidates(scope, false);
};

const depthOf = (fiber: Fiber | null): number => {
  let depth = 0;
  for (let current = fiber; current; current = current.return) depth++;
  return depth;
};

const locate = async (
  fiber: Fiber,
): Promise<{
  rect: TargetRect | null;
  hostInstance: unknown;
  offscreen: OffscreenHint | null;
}> => {
  const { width, height } = Dimensions.get('window');
  const offset = await presentationOffset(fiber);
  let best: { rect: TargetRect; hostInstance: unknown } | null = null;
  let offscreen: OffscreenHint | null = null;
  for (const node of topLevelHostNodes(fiber)) {
    const measured = await measure(node);
    if (!measured || measured.width <= 0 || measured.height <= 0) continue;
    const rect = {
      ...measured,
      x: measured.x + offset.dx,
      y: measured.y + offset.dy,
    };
    if (isOnScreen(rect)) {
      if (
        !best ||
        rect.width * rect.height > best.rect.width * best.rect.height
      ) {
        best = { rect, hostInstance: publicInstanceOf(node) };
      }
    } else if (!offscreen) {
      // Sideways first: a page of a swipeable row can also sit lower down.
      if (rect.x >= width) offscreen = 'right';
      else if (rect.x + rect.width <= 0) offscreen = 'left';
      else if (rect.y >= height) offscreen = 'down';
      else if (rect.y + rect.height <= 0) offscreen = 'up';
    }
  }
  return {
    rect: best?.rect ?? null,
    hostInstance: best?.hostInstance,
    offscreen: best ? null : offscreen,
  };
};

const scopeFor = (root: Fiber, scoped: Fiber | null) => scoped ?? root;

const MAX_CONTEXT_HOPS = 6;
const MAX_CONTEXT_LENGTH = 60;
const contextCache = new WeakMap<object, string>();

// The nearest text around an element that isn't its own label: the row, card
// or section it sits in. "Buy" alone is ambiguous on a search results list;
// "Buy" in "BB, BlackBerry Ltd, NYSE" isn't.
const computeContext = (candidate: Candidate, label: string): string => {
  let current = candidate.fiber.return;
  for (let hop = 0; current && hop < MAX_CONTEXT_HOPS; hop++) {
    const text = deepText(current).replace(INVISIBLE, '').replace(/\s+/g, ' ');
    const rest = text.replace(label, '').replace(/\s+/g, ' ').trim();
    if (rest.length >= 2) return redact(rest).slice(0, MAX_CONTEXT_LENGTH);
    current = current.return;
  }
  return '';
};

const contextFor = (candidate: Candidate, label: string): string => {
  const props = candidate.fiber.memoizedProps;
  const cached = props ? contextCache.get(props) : undefined;
  if (cached !== undefined) return cached;
  const context = computeContext(candidate, label);
  if (props) contextCache.set(props, context);
  return context;
};

const keyOf = (candidate: Candidate, withContext = false): ElementKey => {
  const label = labelFor(candidate);
  return {
    label,
    role: roleFor(candidate),
    testID: testIdOf(candidate.fiber),
    context: withContext ? contextFor(candidate, label) : '',
  };
};

/** Cheap fingerprint of what's tappable; changes when the screen meaningfully changes. */
export const screenSignature = (root: Fiber, scoped: Fiber | null): string =>
  findCandidates(scopeFor(root, scoped))
    .map(
      (candidate) =>
        `${labelFor(candidate)}${isDisabled(candidate.fiber) ? '~' : ''}${
          isSelected(candidate.fiber) ? '*' : ''
        }`,
    )
    .join('|');

export const collectScreenElements = async (
  root: Fiber,
  scoped: Fiber | null,
): Promise<ScreenElement[]> => {
  const candidates = findCandidates(scopeFor(root, scoped));
  // Context only where it's needed: labels that appear more than once.
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    const id = `${labelFor(candidate)}|${roleFor(candidate)}`;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const located = await Promise.all(
    candidates.map(async (candidate) => ({
      candidate,
      key: keyOf(
        candidate,
        (counts.get(`${labelFor(candidate)}|${roleFor(candidate)}`) ?? 0) > 1,
      ),
      container: nearestPresentedContainer(candidate.fiber),
      ...(await locate(candidate.fiber)),
    })),
  );
  let usable = located.filter(
    (entry) => entry.key.label && (entry.rect || entry.offscreen),
  );

  // A sheet or modal covers the screen behind it: keep only the top-most one.
  const visibleContainers = usable
    .filter((entry) => entry.rect && entry.container)
    .map((entry) => entry.container);
  if (visibleContainers.length > 0) {
    const top = visibleContainers.reduce((a, b) =>
      depthOf(b) > depthOf(a) ? b : a,
    );
    usable = usable.filter((entry) => entry.container === top);
  }

  const seen = new Set<string>();
  const elements = usable
    .filter((entry) => {
      const key = entry.rect
        ? `${entry.key.label}@${Math.round(entry.rect.x)},${Math.round(
            entry.rect.y,
          )}`
        : `${entry.key.label}@${entry.offscreen}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      if (a.rect && b.rect) return a.rect.y - b.rect.y || a.rect.x - b.rect.x;
      return a.rect ? -1 : b.rect ? 1 : 0;
    })
    .slice(0, MAX_ELEMENTS);

  return elements.map((entry, index) => ({
    id: `e${index}`,
    key: entry.key,
    label: entry.key.label,
    role: entry.key.role,
    disabled: isDisabled(entry.candidate.fiber),
    selected: isSelected(entry.candidate.fiber),
    value: valueOf(entry.candidate),
    presented: entry.container !== null,
    offscreen: entry.offscreen,
    rect: entry.rect,
    hostInstance: entry.hostInstance,
  }));
};

const sameKey = (a: ElementKey, b: ElementKey) =>
  a.testID && b.testID
    ? a.testID === b.testID && a.role === b.role
    : a.label === b.label && a.role === b.role;

const distance = (a: TargetRect, b: TargetRect) =>
  Math.hypot(
    a.x + a.width / 2 - (b.x + b.width / 2),
    a.y + a.height / 2 - (b.y + b.height / 2),
  );

/**
 * Find an element again on the live tree. React swaps its internal nodes on
 * re-render, so holding on to the old one goes stale; looking it up by label
 * (or testID) each time doesn't. Null means it's no longer on this screen.
 */
export const findElement = async (
  root: Fiber,
  scoped: Fiber | null,
  element: Pick<ScreenElement, 'key' | 'fixedRect'>,
  /** Where it was last seen: among look-alikes, the closest one is ours. */
  near: TargetRect | null = null,
): Promise<LocatedElement | null> => {
  if (element.fixedRect) {
    const rect = element.fixedRect();
    return rect
      ? {
          rect,
          hostInstance: undefined,
          offscreen: null,
          disabled: false,
          selected: false,
          value: null,
        }
      : null;
  }
  let matches = findCandidates(scopeFor(root, scoped)).filter((candidate) =>
    sameKey(keyOf(candidate), element.key),
  );
  // Several buttons share the label: keep the ones in the same row or card.
  if (matches.length > 1 && element.key.context) {
    const sameContext = matches.filter(
      (candidate) =>
        contextFor(candidate, element.key.label) === element.key.context,
    );
    if (sameContext.length > 0) matches = sameContext;
  }
  let best: { located: LocatedElement; score: number } | null = null;
  let fallback: LocatedElement | null = null;
  for (const candidate of matches) {
    const where = await locate(candidate.fiber);
    const located: LocatedElement = {
      ...where,
      disabled: isDisabled(candidate.fiber),
      selected: isSelected(candidate.fiber),
      value: valueOf(candidate),
    };
    if (where.rect) {
      if (!near) return located;
      const score = distance(where.rect, near);
      if (!best || score < best.score) best = { located, score };
    } else if (where.offscreen && !fallback) {
      fallback = located;
    }
  }
  return best?.located ?? fallback;
};

const synthetic = (
  index: number,
  label: string,
  role: string,
  fixedRect: () => TargetRect | null,
): ScreenElement | null => {
  const rect = fixedRect();
  if (!rect) return null;
  return {
    id: `e${index}`,
    key: { label, role, testID: null, context: '' },
    label,
    role,
    disabled: false,
    selected: false,
    value: null,
    presented: false,
    offscreen: null,
    rect,
    hostInstance: undefined,
    fixedRect,
  };
};

/** The iOS 26+ native tab bar isn't in the React tree, so add its tabs by position. */
export const syntheticTab = (
  index: number,
  label: string,
  target: NativeTabTarget,
): ScreenElement | null =>
  synthetic(index, label, 'tab', () => nativeTabRect(target));

/** True when the screen already lists something that works as "back". */
export const hasBackElement = (elements: ScreenElement[]): boolean =>
  elements.some((element) => element.rect && BACK_LABEL.test(element.label));

/** The native stack header's back arrow isn't in the React tree either. */
export const syntheticBack = (
  index: number,
  topInset: number,
): ScreenElement | null =>
  synthetic(index, 'Back arrow (top left)', 'button', () => ({
    x: BACK_BUTTON_LEFT,
    y: topInset,
    width: BACK_BUTTON_SIZE,
    height: BACK_BUTTON_SIZE,
  }));
