import { Platform } from 'react-native';

// Talks to the guide server (VoiceSimple/server). The iOS Simulator shares the
// Mac's network, so localhost reaches it; the Android emulator uses 10.0.2.2.

export type GuideAction =
  | 'point'
  | 'scroll'
  | 'back'
  | 'done'
  | 'refuse'
  | 'unsure';

export type GuideDecision = {
  action: GuideAction;
  elementId: string | null;
  say: string;
};

export type GuideWireElement = {
  id: string;
  label: string;
  role: string;
  disabled: boolean;
  offscreen: 'up' | 'down' | 'left' | 'right' | null;
  /** Text around it, when other buttons share the label. */
  context?: string;
};

export type GuideHistoryEntry = {
  screen: string;
  action: string;
  label?: string;
};

export type GuideBrainRequest = {
  goal: string;
  screen: string;
  elements: GuideWireElement[];
  history: GuideHistoryEntry[];
  /** Labels of the planned steps still ahead. */
  plan?: string[];
};

export type GuidePlanStep = { label: string; say: string };

export type GuidePlan = {
  action: 'plan' | 'refuse';
  say: string;
  steps: GuidePlanStep[];
};

export type GuidePlanRequest = {
  goal: string;
  screen: string;
  elements: GuideWireElement[];
};

const ACTIONS: readonly string[] = [
  'point',
  'scroll',
  'back',
  'done',
  'refuse',
  'unsure',
];
const TIMEOUT_MS = 20_000;

let serverUrl =
  Platform.OS === 'android' ? 'http://10.0.2.2:8787' : 'http://localhost:8787';

export const setGuideServerUrl = (url: string) => {
  serverUrl = url.replace(/\/$/, '');
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isGuideAction = (value: unknown): value is GuideAction =>
  typeof value === 'string' && ACTIONS.includes(value);

const toDecision = (body: unknown): GuideDecision | null => {
  if (!isRecord(body) || !isGuideAction(body['action'])) return null;
  const say = body['say'];
  const elementId = body['elementId'];
  if (typeof say !== 'string') return null;
  return {
    action: body['action'],
    say,
    elementId: typeof elementId === 'string' ? elementId : null,
  };
};

const toPlan = (body: unknown): GuidePlan | null => {
  if (!isRecord(body)) return null;
  const action = body['action'];
  const say = body['say'];
  const steps = body['steps'];
  if ((action !== 'plan' && action !== 'refuse') || typeof say !== 'string')
    return null;
  if (!Array.isArray(steps)) return null;
  return {
    action,
    say,
    steps: steps.flatMap((step: unknown) =>
      isRecord(step) &&
      typeof step['label'] === 'string' &&
      typeof step['say'] === 'string'
        ? [{ label: step['label'], say: step['say'] }]
        : [],
    ),
  };
};

export class GuideServerUnreachableError extends Error {}

const post = async <T>(
  path: string,
  request: unknown,
  read: (body: unknown) => T | null,
): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${serverUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
  } catch {
    throw new GuideServerUnreachableError(
      "I can't reach the guide brain. Make sure the guide server is running on your Mac.",
    );
  } finally {
    clearTimeout(timer);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      isRecord(body) && typeof body['error'] === 'string'
        ? body['error']
        : `Guide server error ${response.status}`;
    throw new Error(message);
  }
  const result = read(body);
  if (!result)
    throw new Error('The guide server sent a reply I could not read.');
  return result;
};

/** The single next step for the screen the user is on. */
export const requestNextStep = (
  request: GuideBrainRequest,
): Promise<GuideDecision> => post('/next-step', request, toDecision);

/** The whole route, planned once up front so later steps need no round trip. */
export const requestPlan = (request: GuidePlanRequest): Promise<GuidePlan> =>
  post('/plan', request, toPlan);

/** Dev builds only: send what the guide is doing to the server log, for debugging. */
export const debugLog = (event: string, data: Record<string, unknown>) => {
  if (!__DEV__) return;
  fetch(`${serverUrl}/log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, ...data }),
  }).catch(() => undefined);
};
