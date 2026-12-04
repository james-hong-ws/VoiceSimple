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
  offscreen: 'up' | 'down' | null;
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

export class GuideServerUnreachableError extends Error {}

export const requestNextStep = async (
  request: GuideBrainRequest,
): Promise<GuideDecision> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${serverUrl}/next-step`, {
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
  const decision = toDecision(body);
  if (!decision)
    throw new Error('The guide server sent a reply I could not read.');
  return decision;
};
