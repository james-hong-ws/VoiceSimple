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
} from '@wealthsimple/mint-mobile';
import type { TargetRect } from './find-target';
import {
  extractVariables,
  matchPlan,
  resolvePlan,
} from './plans/voice-guide-plans';
import type { GuideNavigationRef } from './types';
import { useGuideSession } from './use-guide-session.hook';
import { useIsVoiceGuideEnabled } from './use-is-voice-guide-enabled.hook';
import { useVoiceInput } from './use-voice-input.hook';

const RING_PADDING = 6;
const ARROW_SIZE = 32;
const FAB_BOTTOM_OFFSET = 110;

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
  'Set up a recurring deposit',
  'Where are my tax documents?',
];
const FALLBACK_MESSAGE =
  'I can help you send money, make a deposit, set up a recurring deposit, or find your tax documents.';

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
  const [panelOpen, setPanelOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const handleRequest = useCallback(
    (text: string) => {
      const plan = matchPlan(text);
      if (!plan) {
        setMessage(FALLBACK_MESSAGE);
        return;
      }
      setMessage(null);
      setPanelOpen(false);
      setQuery('');
      session.start(resolvePlan(plan, extractVariables(text)));
    },
    [session],
  );

  const voice = useVoiceInput({
    onTranscript: setQuery,
    onFinal: handleRequest,
  });

  const keyboardHeight = useKeyboardHeight();
  const step = session.plan?.steps[session.stepIndex];
  const captionAtTop = session.rect
    ? session.rect.y + session.rect.height / 2 >
      Dimensions.get('window').height / 2
    : true;
  const caption = session.offRoute
    ? 'Looks like you left the flow. Go back, or tap Stop.'
    : session.sayOverride ?? step?.say;

  return (
    <View
      ref={rootRef}
      testID="voice-guide-overlay"
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
    >
      {session.status === 'guiding' && session.rect && !screenReaderEnabled && (
        <Highlight rect={session.rect} reduceMotion={reduceMotion} />
      )}

      {session.status === 'guiding' && session.plan && (
        <View
          pointerEvents="box-none"
          style={[
            styles.caption,
            captionAtTop
              ? { top: insets.top + 8 }
              : {
                  bottom:
                    keyboardHeight > 0
                      ? keyboardHeight + 8
                      : insets.bottom + FAB_BOTTOM_OFFSET,
                },
          ]}
        >
          <MintCard variant="primary">
            <MintStack gap={8}>
              <MintText variant="label.small">
                {`${session.plan.title} · Step ${session.stepIndex + 1} of ${
                  session.plan.steps.length
                }`}
              </MintText>
              <MintText variant="body.medium">{caption ?? ''}</MintText>
              {!session.rect && !session.offRoute && (
                <MintText variant="label.small">
                  {session.scrollHint
                    ? `Scroll ${session.scrollHint} to find it.`
                    : 'Looking for it on screen…'}
                </MintText>
              )}
              <MintStack direction="row" gap={8}>
                <MintButton
                  size="small"
                  variant="secondary"
                  onPress={session.stop}
                >
                  Stop
                </MintButton>
              </MintStack>
            </MintStack>
          </MintCard>
        </View>
      )}

      {session.status === 'done' && session.plan && (
        <View
          pointerEvents="box-none"
          style={[styles.caption, { top: insets.top + 8 }]}
        >
          <MintCard variant="primary">
            <MintStack gap={8}>
              <MintText variant="body.medium">{session.plan.outro}</MintText>
              <MintButton
                size="small"
                variant="secondary"
                onPress={session.stop}
              >
                Done
              </MintButton>
            </MintStack>
          </MintCard>
        </View>
      )}

      {panelOpen && session.status !== 'guiding' && (
        <View
          pointerEvents="box-none"
          style={[styles.panel, { bottom: insets.bottom + FAB_BOTTOM_OFFSET }]}
        >
          <MintCard variant="primary">
            <MintStack gap={12}>
              <MintText variant="body.medium">
                What would you like to do?
              </MintText>
              <MintInput.Text
                label="Ask the guide"
                value={query}
                onChangeText={setQuery}
                testId="voice-guide-input"
              />
              <MintStack direction="row" gap={8} align="center">
                {voice.isAvailable && (
                  <MintIconButton
                    name="Voice"
                    accessibilityLabel={
                      voice.isListening
                        ? 'Stop listening'
                        : 'Speak your request'
                    }
                    variant={voice.isListening ? 'negative' : 'secondary'}
                    onPress={voice.isListening ? voice.stop : voice.start}
                  />
                )}
                <MintButton
                  onPress={() => handleRequest(query)}
                  state={query.trim() ? 'active' : 'inactive'}
                >
                  Guide me
                </MintButton>
                <MintButton
                  variant="secondary"
                  onPress={() => setPanelOpen(false)}
                >
                  Close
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

      {!panelOpen && session.status !== 'guiding' && (
        <View
          pointerEvents="box-none"
          style={[styles.fab, { bottom: insets.bottom + FAB_BOTTOM_OFFSET }]}
        >
          <MintIconButton
            name="AiVoice"
            accessibilityLabel="Open voice guide"
            size="large"
            onPress={() => {
              session.stop();
              setMessage(null);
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
    borderColor: '#F59E0B',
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
    left: 12,
    right: 12,
  },
  fab: {
    position: 'absolute',
    right: 16,
  },
});
