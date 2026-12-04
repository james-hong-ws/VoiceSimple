import { ANY_SCREEN } from '../types';
import type {
  FiberQuery,
  GuidePlan,
  GuideStep,
  GuideTargetSpec,
  GuideVariables,
} from '../types';

const MOVE_TAB: GuideStep = {
  screen: ANY_SCREEN,
  targets: [
    { label: 'Move' },
    { testID: 'exchange-right-24' },
    { nativeTab: 2, tabCount: 4 },
  ],
  say: 'Tap Move in the bottom bar. It is the icon with two arrows. Everything that moves money lives here.',
};

const fundingSelect = (label: 'From' | 'To'): FiberQuery => ({
  component: 'FundingPointSelect',
  props: { label },
});

const fundingChosen = (label: 'From' | 'To'): FiberQuery => ({
  component: 'FundingPointSelect',
  props: { label, fundingPointId: { truthy: true } },
});

const fundingSheetOpen = (target: 'from' | 'to'): FiberQuery => ({
  component: 'SelectFundingPointSheet',
  props: { target, currentState: 'active' },
});

const fundingRows = (target: 'from' | 'to'): GuideTargetSpec => ({
  component: 'FundingPointRow',
  within: fundingSheetOpen(target),
});

const bankRows: GuideTargetSpec = {
  component: 'FundingPointRowBankAccount',
  within: fundingSheetOpen('from'),
};

const landingSteps = (opts: {
  fromSay: string;
  pickFromSay: string;
  toSay: string;
  pickToSay: string;
  preferBank?: boolean;
}): GuideStep[] => [
  {
    screen: 'MMTransfersScreenLanding',
    targets: [fundingSelect('From'), { text: 'From' }],
    say: opts.fromSay,
    doneWhen: [fundingSheetOpen('from'), fundingChosen('From')],
  },
  {
    screen: 'MMTransfersScreenLanding',
    targets: opts.preferBank
      ? [bankRows, fundingRows('from')]
      : [fundingRows('from')],
    say: opts.pickFromSay,
    activeWhen: [fundingSheetOpen('from')],
    doneWhen: [fundingChosen('From')],
  },
  {
    screen: 'MMTransfersScreenLanding',
    targets: [fundingSelect('To'), { text: 'To' }],
    say: opts.toSay,
    doneWhen: [fundingSheetOpen('to'), fundingChosen('To')],
  },
  {
    screen: 'MMTransfersScreenLanding',
    targets: [fundingRows('to')],
    say: opts.pickToSay,
    activeWhen: [fundingSheetOpen('to')],
    doneWhen: [fundingChosen('To')],
  },
  {
    screen: 'MMTransfersScreenLanding',
    targets: [{ text: 'Next', requireEnabled: true }, { text: 'Next' }],
    say: 'Both accounts are set. Tap Next.',
  },
];

const recurringSheetOpen: FiberQuery = {
  component: 'RecurringTransferActionsBottomSheet',
  props: { currentState: 'active' },
};

const mmNextEnabled: FiberQuery = { text: 'Next', props: { state: 'active' } };

const scheduleSheetOpen: FiberQuery = {
  component: 'ScheduleSheet',
  props: { state: 'active' },
};

const frequencyPickerOpen: FiberQuery = {
  component: 'ScheduleFrequencyPicker',
  props: { state: 'active' },
};

const scheduleSteps: GuideStep[] = [
  {
    screen: 'MMTransfersScreenAmountInput',
    targets: [{ testID: 'schedule-button' }],
    say: 'This chip sets when it starts and how often it repeats. Tap it.',
    doneOnceSeen: [scheduleSheetOpen],
  },
  {
    screen: 'MMTransfersScreenAmountInput',
    targets: [{ testID: 'schedule-sheet-frequency-row' }],
    say: 'Start date is when the first deposit happens. Tap Frequency to choose how often.',
    activeWhen: [scheduleSheetOpen],
    doneOnceSeen: [frequencyPickerOpen],
  },
  {
    screen: 'MMTransfersScreenAmountInput',
    targets: [
      {
        testID: 'schedule-sheet-frequency-biweekly',
        say: 'Pick how often. Every two weeks lines up with most paycheques.',
      },
      { testID: 'schedule-sheet-frequency-weekly' },
      { testID: 'schedule-sheet-frequency-monthly' },
    ],
    say: 'Pick how often you want it to repeat. Match it to when you get paid.',
    activeWhen: [frequencyPickerOpen],
  },
  {
    screen: 'MMTransfersScreenAmountInput',
    targets: [{ label: 'Close', within: scheduleSheetOpen }],
    say: 'Your schedule is saved. Tap the X to close this.',
    activeWhen: [scheduleSheetOpen],
  },
];

const amountSteps = (
  amountSay: string,
  nextSay: string,
  withSchedule = false,
): GuideStep[] => [
  {
    screen: 'MMTransfersScreenAmountInput',
    targets: [{ testID: 'amount-input' }],
    say: amountSay,
    doneWhen: [mmNextEnabled],
  },
  ...(withSchedule ? scheduleSteps : []),
  {
    screen: 'MMTransfersScreenAmountInput',
    targets: [
      { text: 'Next', requireEnabled: true },
      { text: 'Review' },
      { text: 'Next' },
    ],
    say: nextSay,
  },
];

export const VOICE_GUIDE_PLANS: GuidePlan[] = [
  {
    id: 'send-money',
    title: 'Send an Interac e-Transfer',
    keywords: [
      'send',
      'e-transfer',
      'etransfer',
      'interac',
      'pay someone',
      'transfer to',
    ],
    intro: "Sure, I'll walk you through sending an e-Transfer.",
    outro:
      "That's it. Next time it's Move, e-Transfer, pick a contact, amount, send.",
    steps: [
      MOVE_TAB,
      {
        screen: 'MoveTabScreen',
        targets: [
          { testID: 'etransfer-button' },
          { text: 'Interac e-Transfer' },
        ],
        say: 'Tap Interac e-Transfer. This is how you send money to a person by email or phone.',
      },
      {
        screen: 'ScreenContacts',
        targets: [],
        say: 'Pick {contact} from your contacts.',
        contactStep: true,
      },
      {
        screen: 'ScreenCreateContact',
        targets: [{ testID: 'screen-create-contact::identifier-input' }],
        say: "Type {contact}'s email or phone number here.",
        doneWhen: [
          {
            testID: 'screen-create-contact::identifier-input',
            props: {
              value: { matches: '^\\S+@\\S+\\.\\S{2,}$|^[\\d\\s()+-]{10,}$' },
            },
          },
        ],
      },
      {
        screen: 'ScreenCreateContact',
        targets: [{ testID: 'screen-create-contact::name-input' }],
        say: "Now type {contact}'s full name, so you'll recognise them next time.",
        doneWhen: [
          {
            testID: 'screen-create-contact::name-input',
            props: { value: { truthy: true } },
          },
        ],
      },
      {
        screen: 'ScreenCreateContact',
        targets: [{ testID: 'screen-create-contact::cta' }, { text: 'Next' }],
        say: 'Tap Next to save {contact} and continue.',
      },
      {
        screen: 'ScreenAmount',
        targets: [{ testID: 'amount-input' }],
        say: 'Type how much you want to send. Your daily limit is shown underneath.',
        doneWhen: [
          { testID: 'screen-amount-next-button', props: { state: 'active' } },
        ],
      },
      {
        screen: 'ScreenAmount',
        targets: [
          { testID: 'screen-amount-next-button', requireEnabled: true },
          { testID: 'screen-amount-next-button' },
        ],
        say: 'Tap Next.',
      },
      {
        screen: 'ScreenSecurityQuestion',
        targets: [{ testID: 'screen-security-question::question-input' }],
        say: '{contact} may need to answer a security question. Type a question only they know.',
        doneWhen: [
          {
            testID: 'screen-security-question::question-input',
            props: { value: { matches: '\\?\\s*$|.{15,}' } },
          },
        ],
      },
      {
        screen: 'ScreenSecurityQuestion',
        targets: [{ testID: 'screen-security-question::answer-input' }],
        say: 'Now type the answer. Tell {contact} the answer in person or by phone, never in the e-Transfer message.',
        doneWhen: [
          {
            testID: 'screen-security-question::cta',
            props: { state: 'active' },
          },
        ],
      },
      {
        screen: 'ScreenSecurityQuestion',
        targets: [
          { testID: 'screen-security-question::cta', requireEnabled: true },
          { testID: 'screen-security-question::cta' },
        ],
        say: 'Tap Next.',
      },
      {
        screen: 'ScreenConfirmation',
        targets: [{ text: 'Send money' }, { text: 'Send' }],
        say: "This is your summary: who, how much, and the message. Tap Send money when you're ready. I won't send it for you.",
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
      'every two weeks',
      'schedule',
      'auto deposit',
    ],
    intro: "Let's automate your deposits.",
    outro:
      'Your recurring deposit is set. Next time: Move, Recurring transfers, Create.',
    steps: [
      MOVE_TAB,
      {
        screen: 'MoveTabScreen',
        targets: [
          { testID: 'recurring-transfers-button' },
          { text: 'Recurring transfers' },
        ],
        say: 'Tap Recurring transfers. This is where you schedule money to move automatically.',
      },
      {
        screen: 'AutoDeposits',
        targets: [
          { testID: 'create-auto-deposits' },
          { text: 'Create recurring transfer' },
        ],
        say: 'Tap Create recurring transfer.',
        doneWhen: [recurringSheetOpen],
      },
      {
        screen: 'AutoDeposits',
        targets: [{ testID: 'sheet-add-money' }, { text: 'Add money' }],
        say: 'Tap Add money. That pulls money in from your bank on a schedule.',
        activeWhen: [recurringSheetOpen],
      },
      ...landingSteps({
        fromSay: 'First, choose where the money comes from. Tap From.',
        pickFromSay:
          'These are your linked banks. Tap the bank the money should come out of each time.',
        preferBank: true,
        toSay: 'Now choose where it goes. Tap To.',
        pickToSay: 'Pick the account the money should land in each time.',
      }),
      ...amountSteps(
        'Enter how much to deposit each time.',
        'Schedule set. Tap Next to review.',
        true,
      ),
      {
        screen: 'MMTransfersScreenConfirmation',
        targets: [{ text: 'Submit' }, { text: 'Confirm' }],
        say: "Check the accounts, amount, frequency and first deposit date. Tap Submit when you're ready. I won't do it for you.",
        sensitive: true,
      },
    ],
  },
  {
    id: 'deposit',
    title: 'Deposit from your bank',
    keywords: ['deposit', 'add money', 'fund', 'top up', 'move money in'],
    intro: "Let's add money from your bank.",
    outro: 'Done. Next time: Move, Add money, From, To, amount.',
    steps: [
      MOVE_TAB,
      {
        screen: 'MoveTabScreen',
        targets: [{ testID: 'add-money-button' }, { text: 'Add money' }],
        say: 'Tap Add money. This brings money in from your bank.',
      },
      ...landingSteps({
        fromSay: 'First, choose where the money comes from. Tap From.',
        pickFromSay:
          'These are your linked banks. Tap the bank you want to deposit from.',
        preferBank: true,
        toSay: 'Now choose which Wealthsimple account receives it. Tap To.',
        pickToSay:
          'Pick the account the money should go into. Each row shows the account type and its balance.',
      }),
      ...amountSteps(
        'Type how much you want to deposit.',
        'Tap Next to review.',
      ),
      {
        screen: 'MMTransfersScreenConfirmation',
        targets: [{ text: 'Submit' }, { text: 'Confirm' }, { text: 'Deposit' }],
        say: "Here's the summary: from, to, amount and when it arrives. Tap Submit when you're ready. I won't do it for you.",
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
    entryDeepLink: `wstrade://tax/${new Date().getFullYear() - 1}/documents`,
    steps: [
      {
        screen: 'TaxDocumentsListScreen',
        targets: [
          { testID: 'tax-document-item-0' },
          { testID: 'tax-documents-card-deck' },
        ],
        say: 'Here are your tax slips. Tap one to open or download it.',
      },
    ],
  },
];

const fill = (value: string, vars: GuideVariables): string =>
  value.replaceAll('{contact}', vars.contact ?? 'the person');

const contactTargets = (vars: GuideVariables): GuideTargetSpec[] =>
  vars.contact
    ? [
        {
          label: vars.contact,
          say: `There's ${vars.contact}. Tap their name.`,
        },
        {
          text: 'New',
          say: `I couldn't find ${vars.contact} in your contacts. Tap New to add them. You only do this once.`,
        },
      ]
    : [
        {
          testID: 'etransfer-contact-row',
          say: 'Pick who you want to pay, or tap New to add someone.',
        },
        { text: 'New' },
      ];

export const resolvePlan = (
  plan: GuidePlan,
  vars: GuideVariables,
): GuidePlan => ({
  ...plan,
  steps: plan.steps.map(
    (step): GuideStep => ({
      ...step,
      say: fill(step.say, vars),
      targets: step.contactStep
        ? contactTargets(vars)
        : step.targets.map((target) => ({
            ...target,
            ...(target.say ? { say: fill(target.say, vars) } : {}),
          })),
    }),
  ),
});

export const matchPlan = (transcript: string): GuidePlan | undefined => {
  const text = transcript.toLowerCase();
  return VOICE_GUIDE_PLANS.find((plan) =>
    plan.keywords.some((keyword) => text.includes(keyword)),
  );
};

export const extractVariables = (transcript: string): GuideVariables => {
  const match = /\bto (?:my |our )?([a-z][a-z'-]+)/i.exec(transcript);
  const word = match?.[1]?.toLowerCase();
  const ignored = [
    'send',
    'pay',
    'the',
    'a',
    'an',
    'someone',
    'somebody',
    'deposit',
    'add',
    'set',
    'find',
    'get',
    'my',
  ];
  if (!word || ignored.includes(word)) return {};
  return { contact: word.charAt(0).toUpperCase() + word.slice(1) };
};
