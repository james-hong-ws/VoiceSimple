import { useCallback, useRef, useState } from 'react';
import type {
  ExpoSpeechRecognitionModule as SpeechModule,
  useSpeechRecognitionEvent as UseSpeechEvent,
} from 'expo-speech-recognition';
import { logger } from '@wealthsimple/mobile-utils-ts';

let speechModule: typeof SpeechModule | undefined;
let useSpeechEvent: typeof UseSpeechEvent | undefined;
try {
  // oxlint-disable-next-line typescript/no-var-requires
  const lib = require('expo-speech-recognition');
  speechModule = lib.ExpoSpeechRecognitionModule;
  useSpeechEvent = lib.useSpeechRecognitionEvent;
} catch (error) {
  logger.warn('[voice-guide] speech recognition native module unavailable', {
    error,
  });
}

const noopUseEvent: typeof UseSpeechEvent = () => undefined;
const subscribe = useSpeechEvent ?? noopUseEvent;

export const useVoiceInput = (opts: {
  onTranscript: (text: string) => void;
  onFinal: (text: string) => void;
}) => {
  const { onTranscript, onFinal } = opts;
  const [isListening, setIsListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latest, setLatest] = useState('');
  const latestRef = useRef('');

  const isAvailable = Boolean(speechModule?.isRecognitionAvailable());

  const start = useCallback(async () => {
    if (!speechModule) return;
    setError(null);
    const current = await speechModule.getPermissionsAsync();
    let granted = current.granted;
    if (!granted && current.canAskAgain) {
      granted = (await speechModule.requestPermissionsAsync()).granted;
    }
    if (!granted) {
      setError(
        'Microphone or speech permission is off. Enable it in Settings.',
      );
      return;
    }
    speechModule.start({
      lang: 'en-CA',
      interimResults: true,
      requiresOnDeviceRecognition: false,
      continuous: false,
      iosTaskHint: 'search',
    });
  }, []);

  const stop = useCallback(() => speechModule?.stop(), []);

  subscribe('start', () => {
    latestRef.current = '';
    setLatest('');
    setIsListening(true);
  });
  subscribe('result', (event) => {
    const text = event.results[0]?.transcript ?? '';
    latestRef.current = text;
    setLatest(text);
    onTranscript(text);
  });
  subscribe('end', () => {
    setIsListening(false);
    const text = latestRef.current;
    latestRef.current = '';
    if (text) onFinal(text);
  });
  subscribe('error', (event) => {
    setIsListening(false);
    setError(event.message || event.error);
  });

  return {
    isAvailable,
    isListening,
    error,
    latest,
    start: () => void start(),
    stop,
  };
};
