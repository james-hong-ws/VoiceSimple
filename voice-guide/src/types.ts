export type GuideTarget =
  | { testID: string }
  | { label: string }
  | { text: string };

export type GuideStep = {
  screen: string;
  target: GuideTarget;
  say: string;
  sensitive?: boolean;
};

export type GuidePlan = {
  id: 'send-money' | 'deposit' | 'recurring-deposit' | 'tax-documents';
  title: string;
  keywords: string[];
  intro: string;
  outro: string;
  steps: GuideStep[];
};

export type GuideVariables = {
  contact?: string;
};
