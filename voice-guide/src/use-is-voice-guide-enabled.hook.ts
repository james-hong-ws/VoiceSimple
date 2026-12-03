import { useInDevelopment } from '@wealthsimple/feature-flag-ts';

export const useIsVoiceGuideEnabled = (): boolean => {
  const inDevelopment = useInDevelopment({ featureName: 'voice-guide' });
  return __DEV__ || inDevelopment;
};
