import type { GuidePlan, GuideStep, GuideVariables } from '../types';

export const VOICE_GUIDE_PLANS: GuidePlan[] = [
  {
    id: 'send-money',
    title: 'Send money with Interac e-Transfer',
    keywords: ['send', 'e-transfer', 'etransfer', 'interac', 'pay someone'],
    intro: "Sure, I'll walk you through sending an e-Transfer.",
    outro: "That's it. You're all set.",
    steps: [
      {
        screen: 'HomeScreen',
        target: { label: 'Move' },
        say: 'Tap Move in the bottom bar.',
      },
      {
        screen: 'MoveTabScreen',
        target: { testID: 'etransfer-button' },
        say: 'Now tap Interac e-Transfer.',
      },
      {
        screen: 'ScreenContacts',
        target: { label: '{contact}' },
        say: 'Pick {contact} from your contacts.',
      },
      {
        screen: 'ScreenAmount',
        target: { testID: 'screen-amount-next-button' },
        say: 'Type how much you want to send, then tap Next.',
      },
      {
        screen: 'ScreenSecurityQuestion',
        target: { testID: 'screen-security-question::cta' },
        say: 'Set a security question if asked, then continue.',
      },
      {
        screen: 'ScreenConfirmation',
        target: { text: 'Send money' },
        say: "Check the details. Tap Send money when you're ready. I won't send it for you.",
        sensitive: true,
      },
    ],
  },
  {
    id: 'recurring-deposit',
    title: 'Set up a recurring deposit',
    keywords: [
      'recurring',
      'automatic',
      'every week',
      'every month',
      'schedule',
      'auto deposit',
    ],
    intro: "Let's automate your deposits.",
    outro: 'Your recurring deposit is set up.',
    steps: [
      {
        screen: 'HomeScreen',
        target: { label: 'Move' },
        say: 'Tap Move in the bottom bar.',
      },
      {
        screen: 'MoveTabScreen',
        target: { testID: 'recurring-transfers-button' },
        say: 'Scroll down and tap Recurring transfers.',
      },
      {
        screen: 'AutoDeposits',
        target: { testID: 'create-auto-deposits' },
        say: 'Tap Create recurring transfer.',
      },
      {
        screen: 'MMTransfersScreenLanding',
        target: { testID: 'frequency-select' },
        say: 'Choose how often, for example every two weeks to match your paycheque.',
      },
      {
        screen: 'MMTransfersScreenConfirmation',
        target: { testID: 'schedule-button' },
        say: "Review the schedule, and tap it when you're ready.",
        sensitive: true,
      },
    ],
  },
  {
    id: 'deposit',
    title: 'Deposit from your bank',
    keywords: ['deposit', 'add money', 'fund', 'top up'],
    intro: "Let's add money from your bank.",
    outro: 'Your deposit is on its way.',
    steps: [
      {
        screen: 'HomeScreen',
        target: { label: 'Move' },
        say: 'Tap Move in the bottom bar.',
      },
      {
        screen: 'MoveTabScreen',
        target: { testID: 'add-money-button' },
        say: 'Tap Add money.',
      },
      {
        screen: 'MMTransfersScreenLanding',
        target: { text: 'Next' },
        say: 'Choose where the money comes from and where it goes, then tap Next.',
      },
      {
        screen: 'MMTransfersScreenAmountInput',
        target: { text: 'Next' },
        say: 'Enter the amount, then tap Next.',
      },
      {
        screen: 'MMTransfersScreenConfirmation',
        target: { text: 'Submit' },
        say: "Review it, and tap Submit when you're ready.",
        sensitive: true,
      },
    ],
  },
  {
    id: 'tax-documents',
    title: 'Find your tax documents',
    keywords: ['tax', 't5', 't4', 'slip', 'documents', 'statement'],
    intro: "I'll take you to your tax documents.",
    outro: 'Tap any document to open it.',
    steps: [
      {
        screen: 'TaxDocumentsListScreen',
        target: { testID: 'tax-document-item-0' },
        say: 'Here are your tax slips. Tap one to open or download it.',
      },
    ],
  },
];

const fill = (value: string, vars: GuideVariables): string =>
  value.replace('{contact}', vars.contact ?? 'your contact');

export const resolvePlan = (
  plan: GuidePlan,
  vars: GuideVariables,
): GuidePlan => ({
  ...plan,
  steps: plan.steps.map(
    (step): GuideStep => ({
      ...step,
      say: fill(step.say, vars),
      target:
        'label' in step.target
          ? { label: fill(step.target.label, vars) }
          : step.target,
    }),
  ),
});

export const matchPlan = (transcript: string): GuidePlan | undefined => {
  const text = transcript.toLowerCase();
  return VOICE_GUIDE_PLANS.find((plan) =>
    plan.keywords.some((keyword) => text.includes(keyword)),
  );
};
