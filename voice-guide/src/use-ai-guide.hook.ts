import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { AccessibilityInfo, type View } from 'react-native';
import { logger } from '@wealthsimple/mobile-utils-ts';
import {
  collectScreenElements,
  findRouteSubtree,
  getRootFiber,
  screenSignature,
  syntheticMoveTab,
  type ScreenElement,
  type TargetRect,
} from './find-target';
import {
  requestNextStep,
  type GuideDecision,
  type GuideHistoryEntry,
  type GuideWireElement,
} from './guide-brain';
import type { GuideNavigationRef, NativeTabTarget } from './types';

// AI mode: for requests no hand-written plan covers. Each time the screen
// meaningfully changes, read what's tappable and ask the guide brain for the
// single next step.

const POLL_MS = 600;
const FOCUS_DELAY_MS = 700;
const MAX_STEPS = 20;
const MAX_HISTORY = 20;
const NATIVE_MOVE_TAB: NativeTabTarget = { nativeTab: 2, tabCount: 4 };
const MOVE_LABEL = /\bmove\b/i;

export type AiGuideStatus = 'idle' | 'thinking' | 'guiding' | 'done';

type Screen = {
  routeKey: string;
  routeName: string;
  root: NonNullable<ReturnType<typeof getRootFiber>>;
  scoped: ReturnType<typeof findRouteSubtree>;
};

const toWire = (element: ScreenElement): GuideWireElement => ({
  id: element.id,
  label: element.label,
  role: element.role,
  disabled: element.disabled,
  offscreen: element.offscreen,
});

const withMoveTab = (elements: ScreenElement[]): ScreenElement[] => {
  if (elements.some((element) => MOVE_LABEL.test(element.label)))
    return elements;
  const tab = syntheticMoveTab(elements.length, NATIVE_MOVE_TAB);
  return tab ? [...elements, tab] : elements;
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
  const [stepNumber, setStepNumber] = useState(0);
  const [isThinking, setIsThinking] = useState(false);

  const statusRef = useRef<AiGuideStatus>('idle');
  const goalRef = useRef('');
  const historyRef = useRef<GuideHistoryEntry[]>([]);
  const targetRef = useRef<ScreenElement | null>(null);
  const signatureRef = useRef<string | null>(null);
  const pendingSignatureRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const staleRef = useRef(false);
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

  const clearTarget = useCallback(() => {
    targetRef.current = null;
    setRect(null);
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

  const apply = useCallback(
    (
      decision: GuideDecision,
      elements: ScreenElement[],
      screenName: string,
    ) => {
      const record = (label?: string) => {
        historyRef.current = [
          ...historyRef.current,
          { screen: screenName, action: decision.action, label },
        ].slice(-MAX_HISTORY);
      };
      if (decision.action === 'point') {
        const element = elements.find(
          (candidate) => candidate.id === decision.elementId,
        );
        if (!element) {
          finish(
            "I couldn't find that on this screen. Tap Stop and ask me again.",
          );
          return;
        }
        record(element.label);
        stepsRef.current += 1;
        setStepNumber(stepsRef.current);
        targetRef.current = element;
        setRect(element.rect);
        setSay(decision.say);
        updateStatus('guiding');
        announce(decision.say);
        focusForScreenReader(element);
        return;
      }
      if (decision.action === 'scroll' || decision.action === 'back') {
        record();
        clearTarget();
        setSay(decision.say);
        updateStatus('guiding');
        announce(decision.say);
        return;
      }
      finish(decision.say);
    },
    [announce, clearTarget, finish, focusForScreenReader, updateStatus],
  );

  const ask = useCallback(async () => {
    if (inFlightRef.current) {
      staleRef.current = true;
      return;
    }
    const screen = readScreen();
    if (!screen) return;
    if (stepsRef.current >= MAX_STEPS) {
      finish("Let's stop here. Ask me again if you need more help.");
      return;
    }
    const session = sessionRef.current;
    inFlightRef.current = true;
    staleRef.current = false;
    setIsThinking(true);
    try {
      const elements = withMoveTab(
        await collectScreenElements(screen.root, screen.scoped),
      );
      const decision = await requestNextStep({
        goal: goalRef.current,
        screen: screen.routeName,
        elements: elements.map(toWire),
        history: historyRef.current,
      });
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
      if (session === sessionRef.current) {
        inFlightRef.current = false;
        setIsThinking(false);
      }
    }
  }, [apply, finish, readScreen]);

  const tick = useCallback(async () => {
    if (statusRef.current !== 'guiding' && statusRef.current !== 'thinking')
      return;
    const screen = readScreen();
    if (!screen) return;
    const signature = signatureOf(screen);
    if (signature !== signatureRef.current) {
      // The screen changed: drop the old ring now, ask once it has settled
      // (same fingerprint on two ticks in a row).
      clearTarget();
      if (pendingSignatureRef.current === signature) {
        signatureRef.current = signature;
        pendingSignatureRef.current = null;
        void ask();
      } else {
        pendingSignatureRef.current = signature;
      }
      return;
    }
    pendingSignatureRef.current = null;
    const target = targetRef.current;
    if (target) {
      const next = await target.remeasure();
      if (targetRef.current === target) setRect(next);
    }
    if (staleRef.current && !inFlightRef.current) void ask();
  }, [ask, clearTarget, readScreen]);

  useEffect(() => {
    if (status !== 'guiding' && status !== 'thinking') return undefined;
    const interval = setInterval(() => void tick(), POLL_MS);
    const unsubscribe = navigationRef.addListener('state', clearTarget);
    return () => {
      clearInterval(interval);
      unsubscribe();
    };
  }, [clearTarget, navigationRef, status, tick]);

  const start = useCallback(
    (goal: string) => {
      sessionRef.current += 1;
      goalRef.current = goal;
      historyRef.current = [];
      stepsRef.current = 0;
      inFlightRef.current = false;
      staleRef.current = false;
      pendingSignatureRef.current = null;
      clearTarget();
      setStepNumber(0);
      setSay(null);
      updateStatus('thinking');
      const screen = readScreen();
      signatureRef.current = screen ? signatureOf(screen) : null;
      void ask();
    },
    [ask, clearTarget, readScreen, updateStatus],
  );

  const stop = useCallback(() => {
    sessionRef.current += 1;
    inFlightRef.current = false;
    setIsThinking(false);
    clearTarget();
    setSay(null);
    updateStatus('idle');
  }, [clearTarget, updateStatus]);

  return { status, say, rect, stepNumber, isThinking, start, stop };
};
