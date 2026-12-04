import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { AccessibilityInfo, Linking, type View } from 'react-native';
import { logger } from '@wealthsimple/mobile-utils-ts';
import {
  anyExists,
  findRouteSubtree,
  findScrollHint,
  findTarget,
  getRootFiber,
  type Fiber,
  type ScrollHint,
  type TargetRect,
} from './find-target';
import { ANY_SCREEN, type GuideNavigationRef, type GuidePlan } from './types';

const POLL_MS = 600;
const NAV_SETTLE_MS = 350;
const FOCUS_DELAY_MS = 700;
const FINISHED_ROUTE = /success|done|complete/i;

export type GuideStatus = 'idle' | 'guiding' | 'done';

type Pick =
  | { kind: 'step'; index: number; offRoute: boolean }
  | { kind: 'done' };

const pickStep = (
  plan: GuidePlan,
  routeName: string,
  current: number,
  reachedLast: boolean,
  conditionRoot: Fiber | null,
  seen: Set<number>,
): Pick => {
  const last = plan.steps.length - 1;
  const onScreen = plan.steps
    .map((step, index) => (step.screen === routeName ? index : -1))
    .filter((index) => index >= 0);
  if (onScreen.length > 0) {
    const open = onScreen.find((index) => {
      const step = plan.steps[index];
      if (!step || !conditionRoot) return true;
      if (seen.has(index)) return false;
      if (step.activeWhen && !anyExists(conditionRoot, step.activeWhen))
        return false;
      if (step.doneWhen && anyExists(conditionRoot, step.doneWhen))
        return false;
      return true;
    });
    return {
      kind: 'step',
      index: open ?? onScreen[onScreen.length - 1] ?? current,
      offRoute: false,
    };
  }
  if (current === last && reachedLast) return { kind: 'done' };
  if (FINISHED_ROUTE.test(routeName) && current > 0) return { kind: 'done' };
  if (plan.steps[current]?.screen === ANY_SCREEN)
    return { kind: 'step', index: current, offRoute: false };
  const anyIndex = plan.steps.findIndex((step) => step.screen === ANY_SCREEN);
  if (current === 0 && anyIndex >= 0)
    return { kind: 'step', index: anyIndex, offRoute: false };
  return { kind: 'step', index: current, offRoute: true };
};

export const useGuideSession = (opts: {
  navigationRef: GuideNavigationRef;
  rootRef: RefObject<View | null>;
  screenReaderEnabled: boolean;
}) => {
  const { navigationRef, rootRef, screenReaderEnabled } = opts;
  const [status, setStatus] = useState<GuideStatus>('idle');
  const [plan, setPlan] = useState<GuidePlan | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [offRoute, setOffRoute] = useState(false);
  const [routeName, setRouteName] = useState<string | undefined>(undefined);
  const [sayOverride, setSayOverride] = useState<string | null>(null);
  const [scrollHint, setScrollHint] = useState<ScrollHint | null>(null);

  const planRef = useRef<GuidePlan | null>(null);
  const stepRef = useRef(0);
  const busyRef = useRef(false);
  const announcedRef = useRef('');
  const focusedRef = useRef(-1);
  const reachedLastRef = useRef(false);
  const seenRef = useRef(new Set<number>());

  const announce = useCallback(
    (text: string) => {
      if (screenReaderEnabled) AccessibilityInfo.announceForAccessibility(text);
    },
    [screenReaderEnabled],
  );

  const finish = useCallback(() => {
    const done = planRef.current;
    planRef.current = null;
    setRect(null);
    setStatus('done');
    if (done) announce(done.outro);
  }, [announce]);

  const tick = useCallback(async () => {
    const active = planRef.current;
    if (!active || busyRef.current) return;
    const route = navigationRef.getCurrentRoute();
    if (!route) return;
    busyRef.current = true;
    try {
      setRouteName(route.name);
      const root = getRootFiber(rootRef.current);
      const scoped = root ? findRouteSubtree(root, route.key) : null;
      const conditionRoot = scoped ?? root;
      active.steps.forEach((step, index) => {
        if (step.screen !== route.name || !step.doneOnceSeen || !conditionRoot)
          return;
        if (anyExists(conditionRoot, step.doneOnceSeen))
          seenRef.current.add(index);
      });
      const picked = pickStep(
        active,
        route.name,
        stepRef.current,
        reachedLastRef.current,
        conditionRoot,
        seenRef.current,
      );
      if (picked.kind === 'done') {
        finish();
        return;
      }
      stepRef.current = picked.index;
      if (picked.index === active.steps.length - 1 && !picked.offRoute) {
        reachedLastRef.current =
          active.steps[picked.index]?.screen === route.name;
      }
      setStepIndex(picked.index);
      setOffRoute(picked.offRoute);
      const step = active.steps[picked.index];
      if (!step) return;
      const found = root ? await findTarget(root, scoped, step.targets) : null;
      if (planRef.current !== active) return;
      setRect(found?.rect ?? null);
      setScrollHint(
        !found && root
          ? await findScrollHint(root, scoped, step.targets)
          : null,
      );
      const say = found?.target.say ?? step.say;
      setSayOverride(found?.target.say ?? null);
      const announceKey = `${picked.index}:${say}`;
      if (announcedRef.current !== announceKey) {
        announcedRef.current = announceKey;
        announce(say);
      }
      if (found && screenReaderEnabled && focusedRef.current !== picked.index) {
        focusedRef.current = picked.index;
        setTimeout(() => {
          try {
            AccessibilityInfo.sendAccessibilityEvent(
              found.hostInstance as Parameters<
                typeof AccessibilityInfo.sendAccessibilityEvent
              >[0],
              'focus',
            );
          } catch (error) {
            logger.warn('[voice-guide] focus failed', { error });
          }
        }, FOCUS_DELAY_MS);
      }
    } finally {
      busyRef.current = false;
    }
  }, [announce, finish, navigationRef, rootRef, screenReaderEnabled]);

  useEffect(() => {
    if (status !== 'guiding') return undefined;
    void tick();
    const interval = setInterval(() => void tick(), POLL_MS);
    const unsubscribe = navigationRef.addListener('state', () => {
      setRect(null);
      setTimeout(() => void tick(), NAV_SETTLE_MS);
    });
    return () => {
      clearInterval(interval);
      unsubscribe();
    };
  }, [navigationRef, status, tick]);

  const start = useCallback(
    (next: GuidePlan) => {
      planRef.current = next;
      stepRef.current = 0;
      announcedRef.current = '';
      focusedRef.current = -1;
      reachedLastRef.current = false;
      seenRef.current = new Set();
      setSayOverride(null);
      setPlan(next);
      setStepIndex(0);
      setRect(null);
      setOffRoute(false);
      setStatus('guiding');
      announce(next.intro);
      if (next.entryDeepLink) void Linking.openURL(next.entryDeepLink);
    },
    [announce],
  );

  const stop = useCallback(() => {
    planRef.current = null;
    setPlan(null);
    setRect(null);
    setStatus('idle');
  }, []);

  return {
    status,
    plan,
    stepIndex,
    rect,
    offRoute,
    routeName,
    sayOverride,
    scrollHint,
    start,
    stop,
  };
};
