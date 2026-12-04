import { z } from 'zod';

// What the app sends each step: the user's goal, where they are, what they can tap.
export const ScreenElementSchema = z.object({
  id: z.string().max(20),
  label: z.string().max(120),
  role: z.string().max(40),
  disabled: z.boolean().optional(),
  offscreen: z.enum(['up', 'down', 'left', 'right']).nullable().optional(),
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
  // Labels of the planned steps still ahead, when the app has a plan.
  plan: z.array(z.string().max(120)).max(15).optional(),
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

// Planning the whole route up front: the app then matches each step on the
// phone by label, and only calls back here when the plan doesn't fit the screen.
export const PlanRequestSchema = z.object({
  goal: z.string().min(1).max(300),
  screen: z.string().max(120),
  elements: z.array(ScreenElementSchema).max(150),
});

export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export const GuidePlanSchema = z.object({
  action: z.enum(['plan', 'refuse']),
  say: z.string(),
  steps: z.array(z.object({ label: z.string(), say: z.string() })),
});

export type GuidePlan = z.infer<typeof GuidePlanSchema>;

export const MAX_PLAN_STEPS = 12;

const ROLE_AND_SCOPE = `You are the Voice Guide inside the Wealthsimple mobile app. Your one job is teaching people how to use the app: you point at one thing on screen at a time and say, in plain friendly language, what to tap or type next. You never tap anything yourself.

You do not explain money, investing, taxes or products, and you never give financial advice or opinions (what to buy, how much to send, which account is better). If the goal is anything other than getting somewhere or doing something in the app, answer with action "refuse" and a short, kind line such as "I can only help you find your way around the app. Try asking me how to do something, like sending money."`;

const ELEMENTS_NOTE = `Elements on screen have an id, a label, a role, whether they're disabled, and "offscreen": "up"/"down" means the user has to scroll to reach it, "left"/"right" means it's on another page of a row they swipe sideways. "Move tab (bottom bar)" is the Move tab. "Back arrow (top left)" is the screen's back button. Labels ending in "icon" are icon-only buttons, named after their icon.`;

const SHARED_RULES = `- Final actions that move money or place orders (Send, Submit, Confirm, Buy, Sell, Withdraw, Pay, Place order): the user checks the details and taps it themselves when they're ready.
- For text fields, say what kind of thing to type, never a specific amount.
- Keep every "say" under 30 words, with no markdown or emojis. Mention where things are when it helps ("in the bottom bar", "at the top").`;

const APP_MAP = `Where things usually are in the app:
- Bottom bar tabs: Home (accounts and balances), Move (everything that moves money), Activity (past transactions), plus Discover and Planning on some versions.
- Move tab, exact labels from the top: "What do you want to do?" (a search box), Add money (deposit from a bank), Transfer money (between your own Wealthsimple accounts), Convert money, VISA Debit, e-Transfer (Interac, send to a person), Pay bill, Wealthsimple Pay, International transfer, Send wire, Receive wire; further down: Add account, Deposit cheque, Recurring transfers (scheduled deposits), Recurring investments.
- Moving money between your own Wealthsimple accounts (for example savings to chequing) is Transfer money: Move tab, then Transfer money, then the From picker (choose an account in the sheet), the To picker, then Next, then the amount.
- Profile and settings are behind the profile icon at the top of Home: documents, tax slips, statements, personal details, security and notifications live there.`;

export const SYSTEM_PROMPT = `${ROLE_AND_SCOPE}

Each turn you receive the user's goal, the current screen's route name, the elements on screen right now, the steps taken so far, and sometimes "planned_route": the labels of the steps planned earlier that are still ahead. Follow the plan when it fits this screen; otherwise find the best way forward.

${ELEMENTS_NOTE}

Choose exactly one action:
- "point": the single best element to use next. elementId must be one of the listed ids. Point at it even when it's offscreen; the app tells the user which way to scroll or swipe. say: one or two short spoken sentences naming it and, where helpful, what it does, e.g. "Tap Transfer. It moves money between your own accounts."
- "scroll": what you need is very likely further down this screen but isn't listed. say which way to scroll.
- "back": the user is in the wrong place and needs to go back, and no back element is listed. say: "Tap the back arrow at the top left." If "Back arrow (top left)" or a close button is listed, use "point" at it instead.
- "done": the goal is reached, or the user has already tapped the final action.
- "refuse": as described above.
- "unsure": you can't find a way forward from what's listed (it may still be loading, or a sheet may be opening). Say briefly what to look for; the app keeps watching and asks you again when the screen changes.

Rules:
${SHARED_RULES}
- Point at a final action when it's next, but say the user should check the details and tap it themselves. Once they have, answer "done".
- A disabled button usually means something above it needs filling in first; point at that instead.
- Never invent ids. If nothing listed fits, use "scroll", "back" or "unsure".

${APP_MAP}`;

export const PLAN_PROMPT = `${ROLE_AND_SCOPE}

You receive the user's goal, the current screen's route name and the elements on it. Plan the whole route from here to the goal, as the ordered list of things the user will tap or type, one per step, at most ${MAX_PLAN_STEPS}.

${ELEMENTS_NOTE}

For each step:
- label: the exact visible label of the button, tab or field, as it appears in the app. Step 1 must be copied exactly from the listed elements. Later steps are on screens you can't see yet: use the label the app most likely shows ("Transfer", "From", "Amount", "Continue", "Review"), short and plain, without quotes or extra words.
- say: what the guide says at that step, under 30 words.

Rules:
${SHARED_RULES}
- Include typing steps (amount, recipient, message) as their own steps, pointing at the field.
- Stop at the final action that moves money or places an order; never plan past it.
- If you're unsure about later screens, plan only what you're confident about. The app will ask you again when it gets there.
- action "plan" with the steps; or "refuse" with empty steps, as described above. "say" is a short opening line for the whole route, e.g. "Let's send an e-Transfer. Four quick steps."

${APP_MAP}`;

// A final action: a commit-style button, or any money verb on a review screen.
// Menu entries like "Transfer" on the Move tab only open a flow, so they don't count.
const COMMIT_LABEL = /^(submit|confirm|place order|send money|send now|send|buy|sell|pay now|withdraw now)\b/i;
const MONEY_VERB = /\b(send|submit|confirm|buy|sell|withdraw|transfer|pay|deposit)\b/i;
const REVIEW_SCREEN = /confirm|review|summary|preview/i;
const SAYS_USER_TAPS = /yourself|when you'?re ready|i won'?t/i;
const USER_TAPS_LINE = "Check the details, then tap it yourself when you're ready. I won't do it for you.";

const isFinalAction = (label: string, role: string, screen: string): boolean =>
  role !== 'text field' &&
  (COMMIT_LABEL.test(label.trim()) || (REVIEW_SCREEN.test(screen) && MONEY_VERB.test(label)));

// The model occasionally leaves markdown debris ("](", "**") on spoken lines.
const cleanSay = (say: string): string =>
  say
    .replace(/[[\]`*]/g, '')
    .replace(/\(\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

const withUserTaps = (say: string): string =>
  SAYS_USER_TAPS.test(say) ? say : `${say.trim()} ${USER_TAPS_LINE}`;

export const buildUserMessage = (request: GuideRequest): string =>
  JSON.stringify({
    goal: request.goal,
    current_screen: request.screen,
    elements: request.elements,
    steps_so_far: request.history,
    ...(request.plan?.length ? { planned_route: request.plan } : {}),
  });

export const buildPlanMessage = (request: PlanRequest): string =>
  JSON.stringify({
    goal: request.goal,
    current_screen: request.screen,
    elements: request.elements,
  });

// Rules the model can't talk its way out of: only real ids, and money-moving
// buttons always end with "you tap it".
export const enforceRules = (raw: GuideDecision, request: GuideRequest): GuideDecision => {
  const decision = { ...raw, say: cleanSay(raw.say) };
  if (decision.action !== 'point') return { ...decision, elementId: null };
  const element = request.elements.find((candidate) => candidate.id === decision.elementId);
  if (!element) {
    return {
      action: 'unsure',
      elementId: null,
      say: "I couldn't find that on this screen. Tap Stop and ask me again.",
    };
  }
  if (isFinalAction(element.label, element.role, request.screen)) {
    return { ...decision, say: withUserTaps(decision.say) };
  }
  return decision;
};

// Same promise for planned steps, which the phone shows without asking again.
export const enforcePlanRules = (plan: GuidePlan): GuidePlan => {
  if (plan.action === 'refuse') return { ...plan, say: cleanSay(plan.say), steps: [] };
  const steps = plan.steps
    .map((step) => ({ label: step.label.trim().slice(0, 120), say: cleanSay(step.say) }))
    .filter((step) => step.label && step.say)
    .slice(0, MAX_PLAN_STEPS)
    .map((step) => (isFinalAction(step.label, 'button', '') ? { ...step, say: withUserTaps(step.say) } : step));
  return { ...plan, say: cleanSay(plan.say), steps };
};
