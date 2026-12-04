import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  Keyboard,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import {
  MintButton,
  MintCard,
  MintIcon,
  MintIconButton,
  MintInput,
  MintStack,
  MintText,
  useMintIsReduceMotionEnabled,
  useMintIsScreenReaderEnabled,
  useMintWindowSize,
} from '@wealthsimple/mint-mobile';
import type { OffscreenHint, TargetRect } from './find-target';
import {
  extractVariables,
  matchPlan,
  resolvePlan,
} from './plans/voice-guide-plans';
import type { GuideNavigationRef } from './types';
import { offscreenHintText, useAiGuide } from './use-ai-guide.hook';
import { useGuideSession } from './use-guide-session.hook';
import { useIsVoiceGuideEnabled } from './use-is-voice-guide-enabled.hook';
import { useVoiceInput } from './use-voice-input.hook';

const RING_PADDING = 6;
const ARROW_SIZE = 32;
const CUE_SIZE = 56;
const FAB_BOTTOM_OFFSET = 110;
// Mint's `large` icon button; the panel opens just above it.
const FAB_SIZE = 58;
const PANEL_GAP = 12;
const PANEL_MAX_WIDTH = 320;

const useKeyboardHeight = (): number => {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', (event) =>
      setHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardWillHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
};

const SUGGESTIONS = [
  'Send money to my mom',
  'Add money from my bank',
  'Where are my tax documents?',
];

const Highlight = ({
  rect,
  reduceMotion,
}: {
  rect: TargetRect;
  reduceMotion: boolean;
}) => {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion) return undefined;
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1200,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);

  const lowerHalf =
    rect.y + rect.height / 2 > Dimensions.get('window').height / 2;
  const ring = {
    left: rect.x - RING_PADDING,
    top: rect.y - RING_PADDING,
    width: rect.width + RING_PADDING * 2,
    height: rect.height + RING_PADDING * 2,
  };
  const arrowTop = lowerHalf
    ? ring.top - ARROW_SIZE - 4
    : ring.top + ring.height + 4;

  return (
    <>
      <View pointerEvents="none" style={[styles.ring, ring]} />
      {!reduceMotion && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ring,
            ring,
            {
              opacity: pulse.interpolate({
                inputRange: [0, 1],
                outputRange: [0.8, 0],
              }),
              transform: [
                {
                  scale: pulse.interpolate({
                    inputRange: [0, 1],
                    outputRange: [1, 1.15],
                  }),
                },
              ],
            },
          ]}
        />
      )}
      <View
        pointerEvents="none"
        style={[
          styles.arrow,
          { top: arrowTop, left: rect.x + rect.width / 2 - ARROW_SIZE / 2 },
        ]}
      >
        <MintIcon name={lowerHalf ? 'ArrowDown' : 'ArrowUp'} size="large" />
      </View>
    </>
  );
};

// Which arrow matches the words: "Scroll down" points down, "Swipe left"
// (to bring in what's off to the right) points left.
const CUE_ICON = {
  down: 'ArrowDown',
  up: 'ArrowUp',
  right: 'ArrowLeft',
  left: 'ArrowRight',
} as const;

const ScrollCue = ({ hint }: { hint: OffscreenHint }) => {
  const { width, height } = useMintWindowSize();
  return (
    <View
      pointerEvents="none"
      style={[
        styles.cue,
        {
          left: width / 2 - CUE_SIZE / 2,
          top: height * (hint === 'up' ? 0.35 : 0.6) - CUE_SIZE / 2,
        },
      ]}
    >
      <MintIcon name={CUE_ICON[hint]} size="large" />
    </View>
  );
};

const CAPTION_STEP = 24;

const overlapsY = (
  top: number,
  bottom: number,
  rect: TargetRect,
  margin: number,
) => rect.y - margin < bottom && rect.y + rect.height + margin > top;

// Where the caption covers the least: never the ring (or its arrow), then as
// few other buttons as possible, then as close to the top or bottom edge as
// possible so it doesn't float over the middle of the content.
const placeCaption = ({
  minTop,
  maxTop,
  height,
  ring,
  obstacles,
}: {
  minTop: number;
  maxTop: number;
  height: number;
  ring: TargetRect | null;
  obstacles: TargetRect[];
}): number => {
  let best = { top: minTop, score: Number.POSITIVE_INFINITY };
  const last = Math.max(minTop, maxTop);
  for (let top = minTop; top <= last + 0.5; top += CAPTION_STEP) {
    const at = Math.min(top, last);
    const bottom = at + height;
    const coversRing =
      ring !== null &&
      overlapsY(at, bottom, ring, RING_PADDING + ARROW_SIZE + 8);
    const covered = obstacles.filter((rect) =>
      overlapsY(at, bottom, rect, 0),
    ).length;
    const fromEdge = Math.min(at - minTop, last - at) / CAPTION_STEP;
    const score = (coversRing ? 1000 : 0) + covered * 10 + fromEdge;
    if (score < best.score) best = { top: at, score };
  }
  return best.top;
};

const VoiceGuide = ({
  navigationRef,
}: {
  navigationRef: GuideNavigationRef;
}) => {
  const rootRef = useRef<View>(null);
  const insets = useSafeAreaInsets();
  const reduceMotion = useMintIsReduceMotionEnabled();
  const screenReaderEnabled = useMintIsScreenReaderEnabled();
  const session = useGuideSession({
    navigationRef,
    rootRef,
    screenReaderEnabled,
  });
  const ai = useAiGuide({ navigationRef, rootRef, screenReaderEnabled });
  const [panelOpen, setPanelOpen] = useState(false);
  const [query, setQuery] = useState('');
  // The field owns its text (uncontrolled): writing `value` back on every
  // keystroke from inside FullWindowOverlay made each key replace the text.
  // When we set the text ourselves (voice, clearing), remount it via the key.
  const [inputKey, setInputKey] = useState(0);
  const replaceQuery = useCallback((text: string) => {
    setQuery(text);
    setInputKey((key) => key + 1);
  }, []);
  const [message, setMessage] = useState<string | null>(null);

  const handleRequest = useCallback(
    (text: string) => {
      const request = text.trim();
      if (!request) return;
      setMessage(null);
      setPanelOpen(false);
      replaceQuery('');
      // Hand-written plans are the fast, reliable path; the AI handles the rest.
      const plan = matchPlan(request);
      if (plan) {
        ai.stop();
        session.start(resolvePlan(plan, extractVariables(request)));
      } else {
        session.stop();
        ai.start(request);
      }
    },
    [ai, replaceQuery, session],
  );

  const voice = useVoiceInput({
    onTranscript: replaceQuery,
    onFinal: handleRequest,
  });

  const keyboardHeight = useKeyboardHeight();
  const windowSize = useMintWindowSize();
  const [captionHeight, setCaptionHeight] = useState(140);
  const aiActive = ai.status !== 'idle';
  const guiding = aiActive
    ? ai.status === 'guiding' || ai.status === 'thinking'
    : session.status === 'guiding' && Boolean(session.plan);
  const finished = aiActive
    ? ai.status === 'done'
    : session.status === 'done' && Boolean(session.plan);
  const activeRect = aiActive ? ai.rect : session.rect;
  const stopGuide = aiActive ? ai.stop : session.stop;

  const step = session.plan?.steps[session.stepIndex];
  const captionBottom =
    keyboardHeight > 0 ? keyboardHeight + 8 : insets.bottom + FAB_BOTTOM_OFFSET;
  const captionTop = placeCaption({
    minTop: insets.top + 8,
    maxTop: windowSize.height - captionBottom - captionHeight,
    height: captionHeight,
    ring: activeRect,
    obstacles: aiActive ? ai.obstacles : [],
  });
  const planCaption = session.offRoute
    ? 'Looks like you left the flow. Go back, or tap Stop.'
    : session.sayOverride ?? step?.say;
  const caption = aiActive ? ai.say ?? 'Looking at this screen…' : planCaption;
  const title = aiActive
    ? ai.stepNumber > 0
      ? `Guide · Step ${ai.stepNumber}`
      : 'Guide'
    : `${session.plan?.title ?? ''} · Step ${session.stepIndex + 1} of ${
        session.plan?.steps.length ?? 0
      }`;
  let hint: string | null = null;
  if (aiActive) {
    if (ai.isThinking) hint = 'Thinking…';
    else if (!ai.rect && ai.hint) hint = offscreenHintText(ai.hint);
  } else if (!session.rect && !session.offRoute) {
    hint = session.scrollHint
      ? `Scroll ${session.scrollHint} to find it.`
      : 'Looking for it on screen…';
  }
  const doneText = aiActive ? ai.say : session.plan?.outro;
  const cue: OffscreenHint | null = activeRect
    ? null
    : aiActive
    ? ai.hint
    : session.scrollHint;

  return (
    <View
      ref={rootRef}
      testID="voice-guide-overlay"
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
    >
      {guiding && activeRect && !screenReaderEnabled && (
        <Highlight rect={activeRect} reduceMotion={reduceMotion} />
      )}

      {guiding && cue && !screenReaderEnabled && <ScrollCue hint={cue} />}

      {guiding && (
        <View
          pointerEvents="box-none"
          style={[styles.caption, { top: captionTop }]}
          onLayout={(event) =>
            setCaptionHeight(event.nativeEvent.layout.height)
          }
        >
          <MintCard variant="primary">
            <MintStack gap={8}>
              <MintText variant="label.small">{title}</MintText>
              <MintText variant="body.medium">{caption ?? ''}</MintText>
              {hint && <MintText variant="label.small">{hint}</MintText>}
              <MintStack direction="row" gap={8}>
                <MintButton
                  size="small"
                  variant="secondary"
                  onPress={stopGuide}
                >
                  Stop
                </MintButton>
              </MintStack>
            </MintStack>
          </MintCard>
        </View>
      )}

      {finished && (
        <View
          pointerEvents="box-none"
          style={[styles.caption, { top: insets.top + 8 }]}
        >
          <MintCard variant="primary">
            <MintStack gap={8}>
              <MintText variant="body.medium">{doneText ?? ''}</MintText>
              <MintButton size="small" variant="secondary" onPress={stopGuide}>
                Done
              </MintButton>
            </MintStack>
          </MintCard>
        </View>
      )}

      {panelOpen && !guiding && (
        <View
          pointerEvents="box-none"
          style={[
            styles.panel,
            {
              bottom: insets.bottom + FAB_BOTTOM_OFFSET + FAB_SIZE + PANEL_GAP,
              width: Math.min(PANEL_MAX_WIDTH, windowSize.width - 32),
            },
          ]}
        >
          <MintCard variant="primary">
            <MintStack gap={8}>
              <MintText variant="label.small">
                What would you like to do?
              </MintText>
              <MintInput.Text
                label="Ask the guide"
                key={inputKey}
                defaultValue={query}
                onChangeText={setQuery}
                testId="voice-guide-input"
              />
              {voice.isAvailable && (
                <MintButton
                  testId="voice-guide-mic"
                  variant={voice.isListening ? 'secondary' : 'primary'}
                  accessibilityLabel={
                    voice.isListening ? 'Stop listening' : 'Speak your request'
                  }
                  onPress={voice.isListening ? voice.stop : voice.start}
                >
                  {voice.isListening ? 'Stop listening' : 'Tap to speak'}
                </MintButton>
              )}
              <MintStack direction="row" gap={8} align="center">
                <MintButton
                  size="small"
                  onPress={() => handleRequest(query)}
                  state={query.trim() ? 'active' : 'inactive'}
                >
                  Guide me
                </MintButton>
              </MintStack>
              {voice.isListening && (
                <MintText variant="label.small">Listening…</MintText>
              )}
              {voice.error && (
                <MintText variant="label.small">{voice.error}</MintText>
              )}
              {message && <MintText variant="label.small">{message}</MintText>}
              <MintStack direction="row" gap={8} wrap="wrap">
                {SUGGESTIONS.map((suggestion) => (
                  <MintButton
                    key={suggestion}
                    size="small"
                    variant="tertiary"
                    onPress={() => handleRequest(suggestion)}
                  >
                    {suggestion}
                  </MintButton>
                ))}
              </MintStack>
            </MintStack>
          </MintCard>
        </View>
      )}

      {!guiding && (
        <View
          pointerEvents="box-none"
          style={[styles.fab, { bottom: insets.bottom + FAB_BOTTOM_OFFSET }]}
        >
          {/* One button in one place: opens the panel, then closes it. */}
          <MintIconButton
            name={panelOpen ? 'Close' : 'AiVoice'}
            accessibilityLabel={
              panelOpen ? 'Close voice guide' : 'Open voice guide'
            }
            size="large"
            onPress={() => {
              if (panelOpen) {
                if (voice.isListening) voice.stop();
                setPanelOpen(false);
                return;
              }
              session.stop();
              ai.stop();
              setMessage(null);
              replaceQuery('');
              setPanelOpen(true);
            }}
            testId="voice-guide-fab"
          />
        </View>
      )}
    </View>
  );
};

export const VoiceGuideOverlay = ({
  navigationRef,
}: {
  navigationRef: GuideNavigationRef;
}) => {
  const enabled = useIsVoiceGuideEnabled();
  const screenReaderEnabled = useMintIsScreenReaderEnabled();
  if (!enabled) return null;
  if (Platform.OS === 'ios' && !screenReaderEnabled) {
    return (
      <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>
        <VoiceGuide navigationRef={navigationRef} />
      </FullWindowOverlay>
    );
  }
  return <VoiceGuide navigationRef={navigationRef} />;
};

const styles = StyleSheet.create({
  ring: {
    position: 'absolute',
    borderWidth: 3,
    borderRadius: 14,
    borderCurve: 'continuous',
    borderColor: '#F59E0B',
  },
  cue: {
    position: 'absolute',
    width: CUE_SIZE,
    height: CUE_SIZE,
    borderRadius: CUE_SIZE / 2,
    borderCurve: 'continuous',
    borderWidth: 3,
    borderColor: '#F59E0B',
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrow: {
    position: 'absolute',
    width: ARROW_SIZE,
    height: ARROW_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    position: 'absolute',
    left: 12,
    right: 12,
  },
  panel: {
    position: 'absolute',
    right: 16,
  },
  fab: {
    position: 'absolute',
    right: 16,
  },
});
