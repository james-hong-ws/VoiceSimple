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
  logger.warn('[voice-guide] speech recognition native module unavailable', { error });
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
  const langRef = useRef<'en-CA' | 'en-US'>('en-CA');

  const begin = (lang: 'en-CA' | 'en-US') =>
    speechModule?.start({
      lang,
      interimResults: true,
      requiresOnDeviceRecognition: false,
      continuous: false,
      iosTaskHint: 'search',
    });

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
      setError('Microphone or speech permission is off. Enable it in Settings.');
      return;
    }
    langRef.current = 'en-CA';
    begin('en-CA');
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
    if (event.error === 'aborted' || event.error === 'no-speech') {
      setError(event.error === 'no-speech' ? "I didn't catch that. Tap to speak and try again." : null);
      return;
    }
    if (langRef.current === 'en-CA') {
      langRef.current = 'en-US';
      begin('en-US');
      return;
    }
    logger.warn('[voice-guide] speech recognition failed', { code: event.error, message: event.message });
    setError(
      'Speech recognition is unavailable here. In the Simulator, turn on Settings > General > Keyboard > Enable Dictation, and pick your Mac microphone under I/O > Audio Input. You can also type your request.',
    );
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
