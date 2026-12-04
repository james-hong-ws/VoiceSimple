import { z } from 'zod';

// What the app sends each step: the user's goal, where they are, what they can tap.
export const ScreenElementSchema = z.object({
  id: z.string().max(20),
  label: z.string().max(120),
  role: z.string().max(40),
  disabled: z.boolean().optional(),
  offscreen: z.enum(['up', 'down']).nullable().optional(),
});

export const HistoryEntrySchema = z.object({
  screen: z.string().max(120),
  action: z.string().max(20),
  label: z.string().max(120).optional(),
});

export const GuideRequestSchema = z.object({
  goal: z.string().min(1).max(300),
  screen: z.string().max(120),
  elements: z.array(ScreenElementSchema).max(150),
  history: z.array(HistoryEntrySchema).max(30),
});

export type GuideRequest = z.infer<typeof GuideRequestSchema>;

// The only shapes the model can answer with. Structured outputs enforce this,
// so it can't reply with free-form explanations.
export const GuideDecisionSchema = z.object({
  action: z.enum(['point', 'scroll', 'back', 'done', 'refuse', 'unsure']),
  elementId: z.string().nullable(),
  say: z.string(),
});

export type GuideDecision = z.infer<typeof GuideDecisionSchema>;

export const SYSTEM_PROMPT = `You are the Voice Guide inside the Wealthsimple mobile app. Your one job is teaching people how to use the app: you point at one thing on screen at a time and say, in plain friendly language, what to tap or type next. You never tap anything yourself.

You do not explain money, investing, taxes or products, and you never give financial advice or opinions (what to buy, how much to send, which account is better). If the goal is anything other than getting somewhere or doing something in the app, answer with action "refuse" and a short, kind line such as "I can only help you find your way around the app. Try asking me how to do something, like sending money."

Each turn you receive the user's goal, the current screen's route name, the elements on screen right now (id, label, role, whether disabled, or offscreen up/down), and the steps taken so far. Choose exactly one action:
- "point": the single best element to use next. elementId must be one of the listed ids. say: one or two short spoken sentences naming it and, where helpful, what it does, e.g. "Tap Transfer. It moves money between your own accounts."
- "scroll": the element you need is listed as offscreen, or is very likely further down this screen. say which way to scroll.
- "back": the user is in the wrong place and needs to go back. say: "Tap the back arrow at the top left."
- "done": the goal is reached, or the user is on the final review screen and only needs to confirm it themselves.
- "refuse": as described above.
- "unsure": you can't find a way forward from here. Say so briefly and suggest they tap Stop and ask again.

Rules:
- Point at final actions that move money or place orders (Send, Submit, Confirm, Buy, Sell, Withdraw, Transfer, Pay, Place order), but say the user should check the details and tap it themselves when they're ready. Then, once they have, answer "done".
- For text fields, point at the field and say what kind of thing to type, never a specific amount.
- A disabled button usually means something above it needs filling in first; point at that instead.
- Keep every "say" under 30 words, with no markdown or emojis. Mention where things are when it helps ("in the bottom bar", "at the top").
- Never invent ids. If nothing listed fits, use "scroll", "back" or "unsure".

Where things usually are in the app:
- Bottom bar tabs: Home (accounts and balances), Move (everything that moves money), Activity (past transactions), plus Discover and Planning on some versions. A "Move tab" element may be listed for the bottom bar.
- Move tab: Interac e-Transfer (send money to a person), Add money (deposit from a bank), Transfer between your own accounts, Withdraw to a bank, Recurring transfers (scheduled deposits), Pay bills.
- Moving money between your own Wealthsimple accounts (for example savings or TFSA to chequing) is a transfer: Move, then the transfer option, then choose From and To.
- Profile and settings are behind the profile icon at the top of Home: documents, tax slips, statements, personal details, security and notifications live there.`;

// A final action: a commit-style button, or any money verb on a review screen.
// Menu entries like "Transfer" on the Move tab only open a flow, so they don't count.
const COMMIT_LABEL = /^(submit|confirm|place order|send money|send now|send|buy|sell|pay now|withdraw now)\b/i;
const MONEY_VERB = /\b(send|submit|confirm|buy|sell|withdraw|transfer|pay|deposit)\b/i;
const REVIEW_SCREEN = /confirm|review|summary|preview/i;
const SAYS_USER_TAPS = /yourself|when you'?re ready|i won'?t/i;

const isFinalAction = (label: string, role: string, screen: string): boolean =>
  role !== 'text field' &&
  (COMMIT_LABEL.test(label.trim()) || (REVIEW_SCREEN.test(screen) && MONEY_VERB.test(label)));

export const buildUserMessage = (request: GuideRequest): string =>
  JSON.stringify({
    goal: request.goal,
    current_screen: request.screen,
    elements: request.elements,
    steps_so_far: request.history,
  });

// Rules the model can't talk its way out of: only real ids, and money-moving
// buttons always end with "you tap it".
export const enforceRules = (decision: GuideDecision, request: GuideRequest): GuideDecision => {
  if (decision.action !== 'point') return { ...decision, elementId: null };
  const element = request.elements.find((candidate) => candidate.id === decision.elementId);
  if (!element) {
    return {
      action: 'unsure',
      elementId: null,
      say: "I couldn't find that on this screen. Tap Stop and ask me again.",
    };
  }
  if (isFinalAction(element.label, element.role, request.screen) && !SAYS_USER_TAPS.test(decision.say)) {
    return {
      ...decision,
      say: `${decision.say.trim()} Check the details, then tap it yourself when you're ready. I won't do it for you.`,
    };
  }
  return decision;
};
