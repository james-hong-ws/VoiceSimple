import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { AccessibilityInfo, type View } from 'react-native';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import { logger } from '@wealthsimple/mobile-utils-ts';
import {
  collectScreenElements,
  findElement,
  findRouteSubtree,
  getRootFiber,
  hasBackElement,
  screenSignature,
  syntheticBack,
  syntheticMoveTab,
  type OffscreenHint,
  type ScreenElement,
  type TargetRect,
} from './find-target';
import {
  debugLog,
  requestNextStep,
  requestPlan,
  type GuideDecision,
  type GuideHistoryEntry,
  type GuidePlanStep,
  type GuideWireElement,
} from './guide-brain';
import type { GuideNavigationRef, NativeTabTarget } from './types';

// AI mode: for requests no hand-written plan covers.
//
// On start we ask the guide brain for the first step and, in parallel, a plan
// of the whole route. After that, each time the user finishes a step we match
// the next planned label against what's on screen right here on the phone
// (instant), and only ask the brain again when the plan doesn't fit.
//
// The ring follows the real element: every tick we look it up again on the
// live tree and re-measure it. If it's offscreen we say which way to scroll or
// swipe; the ring appears once it comes into view.

const POLL_MS = 300;
const TYPING_SETTLE_TICKS = 5;
const IDLE_RECHECK_TICKS = 5;
const PLAN_LOOKAHEAD = 3;
const FOCUS_DELAY_MS = 700;
const MAX_STEPS = 20;
const MAX_HISTORY = 20;
const NATIVE_MOVE_TAB: NativeTabTarget = { nativeTab: 2, tabCount: 4 };
// Only a real Move tab counts; a "Move money" card on Home doesn't replace it.
const MOVE_TAB_LABEL = /^move( tab)?$/i;
const TEXT_FIELD_ROLE = 'text field';

export type AiGuideStatus = 'idle' | 'thinking' | 'guiding' | 'done';

type Screen = {
  routeKey: string;
  routeName: string;
  root: NonNullable<ReturnType<typeof getRootFiber>>;
  scoped: ReturnType<typeof findRouteSubtree>;
};

type Target = {
  element: ScreenElement;
  /** The screen it was pointed on. Leaving that screen finishes the step. */
  routeKey: string | null;
  wasSelected: boolean;
  lastValue: string | null;
  steadyTicks: number;
};

const toWire = (element: ScreenElement): GuideWireElement => ({
  id: element.id,
  label: element.label,
  role: element.role,
  disabled: element.disabled,
  offscreen: element.offscreen,
});

const words = (value: string) =>
  value
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim();

// Words that don't identify a button on their own ("to" is in "What do you want to do?").
const FILLER = new Set([
  'a',
  'an',
  'and',
  'between',
  'for',
  'in',
  'my',
  'of',
  'on',
  'own',
  'the',
  'to',
  'with',
  'your',
]);

/** How well a planned label fits an element: 3 exact, 2 prefix, 1 all key words, 0 no. */
const labelScore = (planned: string, element: ScreenElement): number => {
  const a = words(planned);
  const b = words(element.label);
  if (!a || !b) return 0;
  if (a === b) return 3;
  if (b.startsWith(`${a} `) || a.startsWith(`${b} `)) return 2;
  const key = a.split(' ').filter((word) => !FILLER.has(word));
  if (key.length < 2) return 0;
  const have = new Set(b.split(' '));
  return key.every((word) => have.has(word)) ? 1 : 0;
};

const bestMatch = (
  planned: string,
  elements: ScreenElement[],
): ScreenElement | null => {
  let best: { element: ScreenElement; score: number } | null = null;
  for (const element of elements) {
    // Prefer on-screen and enabled over offscreen or disabled on ties.
    const score =
      labelScore(planned, element) * 4 +
      (element.rect ? 2 : 0) +
      (element.disabled ? 0 : 1);
    if (score >= 4 && (!best || score > best.score)) best = { element, score };
  }
  return best?.element ?? null;
};

const findPlanned = (
  plan: GuidePlanStep[],
  from: number,
  elements: ScreenElement[],
): { index: number; element: ScreenElement } | null => {
  const end = Math.min(plan.length, from + PLAN_LOOKAHEAD);
  for (let index = Math.max(0, from); index < end; index++) {
    const step = plan[index];
    const element = step ? bestMatch(step.label, elements) : null;
    if (element) {
      // A disabled match means something earlier needs doing; let the brain say what.
      return element.disabled ? null : { index, element };
    }
  }
  return null;
};

const sameElement = (a: ScreenElement, b: ScreenElement) =>
  a.key.testID && b.key.testID
    ? a.key.testID === b.key.testID && a.role === b.role
    : a.label === b.label && a.role === b.role;

export const offscreenHintText = (hint: OffscreenHint): string => {
  switch (hint) {
    case 'down':
      return 'Scroll down to find it.';
    case 'up':
      return 'Scroll up to find it.';
    case 'right':
      return 'Swipe left to find it.';
    case 'left':
      return 'Swipe right to find it.';
  }
};

export const useAiGuide = (opts: {
  navigationRef: GuideNavigationRef;
  rootRef: RefObject<View | null>;
  screenReaderEnabled: boolean;
}) => {
  const { navigationRef, rootRef, screenReaderEnabled } = opts;
  const [status, setStatus] = useState<AiGuideStatus>('idle');
  const [say, setSay] = useState<string | null>(null);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [hint, setHint] = useState<OffscreenHint | null>(null);
  // Where the screen's buttons are, so the caption can sit clear of them.
  const [obstacles, setObstacles] = useState<TargetRect[]>([]);
  const [stepNumber, setStepNumber] = useState(0);
  const [isThinking, setIsThinking] = useState(false);

  const statusRef = useRef<AiGuideStatus>('idle');
  const goalRef = useRef('');
  const historyRef = useRef<GuideHistoryEntry[]>([]);
  const planRef = useRef<GuidePlanStep[]>([]);
  const planIndexRef = useRef(-1);
  const targetRef = useRef<Target | null>(null);
  const signatureRef = useRef<string | null>(null);
  const pendingSignatureRef = useRef<string | null>(null);
  const visibleRef = useRef('');
  const idleTicksRef = useRef(0);
  const busyRef = useRef(false);
  const sessionRef = useRef(0);
  const stepsRef = useRef(0);

  const updateStatus = useCallback((next: AiGuideStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const announce = useCallback(
    (text: string) => {
      if (screenReaderEnabled) AccessibilityInfo.announceForAccessibility(text);
    },
    [screenReaderEnabled],
  );

  const readScreen = useCallback((): Screen | null => {
    const route = navigationRef.getCurrentRoute();
    const root = getRootFiber(rootRef.current);
    if (!route || !root) return null;
    return {
      routeKey: route.key,
      routeName: route.name,
      root,
      scoped: findRouteSubtree(root, route.key),
    };
  }, [navigationRef, rootRef]);

  const signatureOf = (screen: Screen) =>
    `${screen.routeKey}#${screenSignature(screen.root, screen.scoped)}`;

  // What the user can tap right now, plus the two things that live outside the
  // React tree: the native Move tab and the native back arrow.
  const readElements = useCallback(
    async (screen: Screen): Promise<ScreenElement[]> => {
      const elements = await collectScreenElements(screen.root, screen.scoped);

      const extra: ScreenElement[] = [];
      // Modal screens and sheets cover the tab bar, so there's no Move tab to point at.
      const coversTabBar = elements.some((element) => element.presented);
      if (
        !coversTabBar &&
        !elements.some((element) => MOVE_TAB_LABEL.test(element.label.trim()))
      ) {
        const tab = syntheticMoveTab(elements.length, NATIVE_MOVE_TAB);
        if (tab) extra.push(tab);
      }
      if (navigationRef.canGoBack?.() && !hasBackElement(elements)) {
        const back = syntheticBack(
          elements.length + extra.length,
          initialWindowMetrics?.insets.top ?? 0,
        );
        if (back) extra.push(back);
      }
      setObstacles(
        elements.flatMap((element) => (element.rect ? [element.rect] : [])),
      );
      return [...elements, ...extra];
    },
    [navigationRef],
  );

  const showTarget = useCallback(
    (where: Pick<ScreenElement, 'rect' | 'offscreen'>) => {
      setRect(where.rect);
      setHint(where.rect ? null : where.offscreen);
    },
    [],
  );

  const clearTarget = useCallback(() => {
    targetRef.current = null;
    setRect(null);
    setHint(null);
  }, []);

  const finish = useCallback(
    (text: string) => {
      clearTarget();
      setSay(text);
      updateStatus('done');
      announce(text);
    },
    [announce, clearTarget, updateStatus],
  );

  const record = useCallback(
    (screenName: string, action: string, label?: string) => {
      historyRef.current = [
        ...historyRef.current,
        { screen: screenName, action, label },
      ].slice(-MAX_HISTORY);
    },
    [],
  );

  const focusForScreenReader = useCallback(
    (element: ScreenElement) => {
      if (!screenReaderEnabled || !element.hostInstance) return;
      setTimeout(() => {
        try {
          AccessibilityInfo.sendAccessibilityEvent(
            element.hostInstance as Parameters<
              typeof AccessibilityInfo.sendAccessibilityEvent
            >[0],
            'focus',
          );
        } catch (error) {
          logger.warn('[voice-guide] AI focus failed', { error });
        }
      }, FOCUS_DELAY_MS);
    },
    [screenReaderEnabled],
  );

  const point = useCallback(
    (element: ScreenElement, text: string, screenName: string) => {
      record(screenName, 'point', element.label);
      stepsRef.current += 1;
      setStepNumber(stepsRef.current);
      targetRef.current = {
        element,
        routeKey: navigationRef.getCurrentRoute()?.key ?? null,
        wasSelected: element.selected,
        lastValue: element.value,
        steadyTicks: 0,
      };
      showTarget(element);
      setSay(text);
      updateStatus('guiding');
      announce(
        element.rect || !element.offscreen
          ? text
          : `${text} ${offscreenHintText(element.offscreen)}`,
      );
      focusForScreenReader(element);
    },
    [
      announce,
      focusForScreenReader,
      navigationRef,
      record,
      showTarget,
      updateStatus,
    ],
  );

  /** Keep the plan position in step with whatever we're pointing at. */
  const syncPlanIndex = useCallback((element: ScreenElement) => {
    const plan = planRef.current;
    for (let index = planIndexRef.current + 1; index < plan.length; index++) {
      const step = plan[index];
      if (step && labelScore(step.label, element) >= 2) {
        planIndexRef.current = index;
        return;
      }
    }
  }, []);

  const apply = useCallback(
    (
      decision: GuideDecision,
      elements: ScreenElement[],
      screenName: string,
    ) => {
      if (decision.action === 'point' || decision.action === 'back') {
        const element =
          decision.action === 'point'
            ? elements.find((candidate) => candidate.id === decision.elementId)
            : elements.find(
                (candidate) => candidate.rect && hasBackElement([candidate]),
              );
        if (element) {
          syncPlanIndex(element);
          point(element, decision.say, screenName);
          return;
        }
        if (decision.action === 'point') {
          finish(
            "I couldn't find that on this screen. Tap Stop and ask me again.",
          );
          return;
        }
      }
      // "unsure" isn't the end: the screen may still be loading or a sheet
      // still opening. Say so, keep watching, and look again when it changes.
      if (
        decision.action === 'scroll' ||
        decision.action === 'back' ||
        decision.action === 'unsure'
      ) {
        record(screenName, decision.action);
        clearTarget();
        setSay(decision.say);
        updateStatus('guiding');
        announce(decision.say);
        return;
      }
      finish(decision.say);
    },
    [announce, clearTarget, finish, point, record, syncPlanIndex, updateStatus],
  );

  const askBrain = useCallback(
    async (
      screen: Screen,
      elements: ScreenElement[],
      rescue?: () => Promise<boolean>,
    ) => {
      if (stepsRef.current >= MAX_STEPS) {
        finish("Let's stop here. Ask me again if you need more help.");
        return;
      }
      const session = sessionRef.current;
      setIsThinking(true);
      try {
        const decision = await requestNextStep({
          goal: goalRef.current,
          screen: screen.routeName,
          elements: elements.map(toWire),
          history: historyRef.current,
          plan: planRef.current
            .slice(planIndexRef.current + 1)
            .map((step) => step.label),
        });
        if (session !== sessionRef.current) return;
        if (decision.action === 'unsure' && rescue && (await rescue())) return;
        if (session !== sessionRef.current) return;
        apply(decision, elements, screen.routeName);
      } catch (error) {
        if (session !== sessionRef.current) return;
        logger.warn('[voice-guide] AI step failed', { error });
        finish(
          error instanceof Error && error.message
            ? error.message
            : 'Something went wrong. Tap Done and try again.',
        );
      } finally {
        if (session === sessionRef.current) setIsThinking(false);
      }
    },
    [apply, finish],
  );

  /** The current step is finished (or there isn't one): show the next. */
  const advance = useCallback(
    async (screen: Screen, elements: ScreenElement[]) => {
      const plan = planRef.current;
      const next = findPlanned(plan, planIndexRef.current + 1, elements);
      const step = next ? plan[next.index] : undefined;
      debugLog('advance', {
        planIndex: planIndexRef.current,
        plan: plan.map((planned) => planned.label),
        local: next?.element.label ?? null,
      });
      if (next && step) {
        planIndexRef.current = next.index;
        point(next.element, step.say, screen.routeName);
        return;
      }
      await askBrain(screen, elements);
    },
    [askBrain, point],
  );

  /**
   * The screen settled into something new, or the target looks finished.
   * Re-read the screen; keep pointing if the step isn't done, else move on.
   */
  const settle = useCallback(
    async (screen: Screen, targetDone: boolean) => {
      if (busyRef.current) return;
      busyRef.current = true;
      const session = sessionRef.current;
      try {
        const elements = await readElements(screen);
        if (session !== sessionRef.current) return;
        visibleRef.current = elements
          .filter((element) => element.rect)
          .map((element) => element.label)
          .join('|');
        const target = targetRef.current;
        debugLog('settle', {
          route: screen.routeName,
          target: target?.element.label ?? null,
          targetDone,
          elements: elements.map(
            (element) =>
              `${element.label}${
                element.rect ? '' : ` (${element.offscreen})`
              }`,
          ),
        });
        // Tabs and the back arrow are drawn at a fixed spot and never "go away",
        // so moving to another screen is what tells us the step is done.
        const moved = Boolean(target && target.routeKey !== screen.routeKey);
        if (target && !targetDone && !moved) {
          const still = elements.find((element) =>
            sameElement(element, target.element),
          );
          const nowSelected = Boolean(still?.selected && !target.wasSelected);
          if (still && !nowSelected) {
            target.element = still;
            showTarget(still);
            return;
          }
        }
        clearTarget();
        await advance(screen, elements);
      } finally {
        if (session === sessionRef.current) busyRef.current = false;
      }
    },
    [advance, clearTarget, readElements, showTarget],
  );

  /** No ring (e.g. after "scroll"): look again when what's visible changes. */
  const recheckIdle = useCallback(
    async (screen: Screen) => {
      const elements = await readElements(screen);
      const visible = elements
        .filter((element) => element.rect)
        .map((element) => element.label)
        .join('|');
      if (visible !== visibleRef.current) await settle(screen, true);
    },
    [readElements, settle],
  );

  const tick = useCallback(async () => {
    if (statusRef.current !== 'guiding' || busyRef.current) return;
    const screen = readScreen();
    if (!screen) return;
    const session = sessionRef.current;

    // The screen changed: act once it has settled (same fingerprint twice).
    const signature = signatureOf(screen);
    if (signature !== signatureRef.current) {
      if (pendingSignatureRef.current !== signature) {
        debugLog('screen changed', {
          v: 4,
          route: screen.routeName,
          scoped: Boolean(screen.scoped),
          signature: signature.slice(0, 300),
        });
      }
      if (pendingSignatureRef.current === signature) {
        signatureRef.current = signature;
        pendingSignatureRef.current = null;
        await settle(screen, false);
        return;
      }
      pendingSignatureRef.current = signature;
    } else {
      pendingSignatureRef.current = null;
    }

    const target = targetRef.current;
    if (!target) {
      idleTicksRef.current += 1;
      if (idleTicksRef.current % IDLE_RECHECK_TICKS === 0) {
        await recheckIdle(screen);
      }
      return;
    }

    // Moved to another screen: wait for it to settle (handled above).
    if (target.routeKey !== screen.routeKey) return;

    // Follow the real element: find it again and re-measure.
    const found = await findElement(screen.root, screen.scoped, target.element);
    if (session !== sessionRef.current || targetRef.current !== target) return;
    if (!found) {
      await settle(screen, false);
      return;
    }
    showTarget(found);
    if (found.selected && !target.wasSelected) {
      await settle(screen, true);
      return;
    }
    // A text field is done once something's typed and they've paused.
    if (target.element.role === TEXT_FIELD_ROLE) {
      if (found.value !== target.lastValue) {
        target.lastValue = found.value;
        target.steadyTicks = 0;
      } else if (found.value && ++target.steadyTicks === TYPING_SETTLE_TICKS) {
        await settle(screen, true);
      }
    }
  }, [readScreen, recheckIdle, settle, showTarget]);

  useEffect(() => {
    if (status !== 'guiding' && status !== 'thinking') return undefined;
    const interval = setInterval(() => void tick(), POLL_MS);
    // Hide the ring while screens animate; the next tick puts it back.
    const unsubscribe = navigationRef.addListener('state', () => {
      setRect(null);
      setHint(null);
    });
    return () => {
      clearInterval(interval);
      unsubscribe();
    };
  }, [navigationRef, status, tick]);

  const start = useCallback(
    (goal: string) => {
      sessionRef.current += 1;
      const session = sessionRef.current;
      goalRef.current = goal;
      historyRef.current = [];
      planRef.current = [];
      planIndexRef.current = -1;
      stepsRef.current = 0;
      idleTicksRef.current = 0;
      pendingSignatureRef.current = null;
      clearTarget();
      setStepNumber(0);
      setSay(null);
      updateStatus('thinking');

      const screen = readScreen();
      if (!screen) {
        finish("I can't read this screen yet. Tap Done and try again.");
        return;
      }
      signatureRef.current = signatureOf(screen);
      busyRef.current = true;
      setIsThinking(true);

      void (async () => {
        try {
          const elements = await readElements(screen);
          if (session !== sessionRef.current) return;
          // The plan takes longer; don't make the first step wait for it.
          const planReady = requestPlan({
            goal,
            screen: screen.routeName,
            elements: elements.map(toWire),
          })
            .then((plan) => {
              if (session !== sessionRef.current) return false;
              if (plan.action === 'refuse') {
                finish(plan.say);
                return false;
              }
              planRef.current = plan.steps;
              const current = targetRef.current;
              if (current) syncPlanIndex(current.element);
              return true;
            })
            .catch((error: unknown) => {
              // No plan just means we ask step by step.
              logger.warn('[voice-guide] AI plan failed', { error });
              return false;
            });
          // If the first step comes back unsure, the plan may still know the way.
          const rescue = async () => {
            if (!(await planReady) || session !== sessionRef.current)
              return false;
            const next = findPlanned(planRef.current, 0, elements);
            const step = next ? planRef.current[next.index] : undefined;
            if (!next || !step) return false;
            planIndexRef.current = next.index;
            point(next.element, step.say, screen.routeName);
            return true;
          };
          await askBrain(screen, elements, rescue);
        } finally {
          if (session === sessionRef.current) busyRef.current = false;
        }
      })();
    },
    [
      askBrain,
      clearTarget,
      finish,
      point,
      readElements,
      readScreen,
      syncPlanIndex,
      updateStatus,
    ],
  );

  const stop = useCallback(() => {
    sessionRef.current += 1;
    busyRef.current = false;
    setIsThinking(false);
    clearTarget();
    setSay(null);
    updateStatus('idle');
  }, [clearTarget, updateStatus]);

  return {
    status,
    say,
    rect,
    hint,
    obstacles,
    stepNumber,
    isThinking,
    start,
    stop,
  };
};
