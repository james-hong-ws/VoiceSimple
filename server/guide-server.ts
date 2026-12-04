// Voice Guide "brain": the app sends what's on screen, Claude picks the next
// thing to tap. Runs on your Mac; the iOS Simulator reaches it at localhost.
//
//   npm start             # in this folder
//
// By default it goes through the Wealthsimple LLM gateway, using your personal
// token from `ws llm proxy token` and the local credential proxy Claude Code
// uses. Set ANTHROPIC_API_KEY to call the Anthropic API directly instead.
// Swap the model with GUIDE_MODEL, the port with PORT.
import { execFileSync } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  GuideDecisionSchema,
  GuidePlanSchema,
  GuideRequestSchema,
  PLAN_PROMPT,
  PlanRequestSchema,
  SYSTEM_PROMPT,
  buildPlanMessage,
  buildUserMessage,
  enforcePlanRules,
  enforceRules,
  type GuideDecision,
  type GuidePlan,
  type GuideRequest,
  type PlanRequest,
} from './guide-logic.ts';

const PORT = Number(process.env.PORT ?? 8787);
const MODEL = process.env.GUIDE_MODEL ?? 'claude-haiku-5-5';
const MAX_BODY_BYTES = 64 * 1024;
const CACHE_SIZE = 200;
// What the phone read off the screen, one line per step. Labels are already
// redacted on the phone. GUIDE_LOG_ELEMENTS=0 turns it off.
const LOG_ELEMENTS = process.env.GUIDE_LOG_ELEMENTS !== '0';

const describeElements = (elements: GuideRequest['elements']): string =>
  elements
    .map(
      (element) =>
        `${element.id} "${element.label}"${element.context ? ` [${element.context}]` : ''}${element.role === 'button' ? '' : ` ${element.role}`}${element.disabled ? ' disabled' : ''}${element.offscreen ? ` (${element.offscreen})` : ''}`,
    )
    .join(', ');

const WS_GATEWAY_URL =
  process.env.WS_LLM_BASE_URL ?? 'http://127.0.0.1:47817/production/default/anthropic';

const wsGatewayToken = (): string =>
  execFileSync('ws', ['llm', 'proxy', 'token', '--environment', 'production', '--profile', 'default'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const makeClient = (): { client: Anthropic; backend: string } => {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) {
    return { client: new Anthropic(), backend: 'Anthropic API (ANTHROPIC_API_KEY)' };
  }
  let token: string;
  try {
    token = wsGatewayToken();
  } catch {
    console.error(
      'Could not get a token from `ws llm proxy token`. Run `ws llm status` to check your LLM login, or set ANTHROPIC_API_KEY.',
    );
    process.exit(1);
  }
  return {
    client: new Anthropic({ apiKey: token, baseURL: WS_GATEWAY_URL }),
    backend: `Wealthsimple LLM gateway (${WS_GATEWAY_URL})`,
  };
};

const { client, backend } = makeClient();

const decide = async (request: GuideRequest): Promise<GuideDecision> => {
  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 2048,
    // Low effort keeps each step around a second; this is a small, structured choice.
    output_config: { effort: 'low', format: zodOutputFormat(GuideDecisionSchema) },
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildUserMessage(request) }],
  });
  if (response.stop_reason === 'refusal') {
    return { action: 'refuse', elementId: null, say: 'I can only help you find your way around the app.' };
  }
  if (!response.parsed_output) {
    return { action: 'unsure', elementId: null, say: "Sorry, I didn't catch that. Tap Stop and ask me again." };
  }
  return enforceRules(response.parsed_output, request);
};

const plan = async (request: PlanRequest): Promise<GuidePlan> => {
  const response = await client.messages.parse({
    model: MODEL,
    max_tokens: 4096,
    output_config: { effort: 'low', format: zodOutputFormat(GuidePlanSchema) },
    system: PLAN_PROMPT,
    messages: [{ role: 'user', content: buildPlanMessage(request) }],
  });
  if (response.stop_reason === 'refusal') {
    return { action: 'refuse', say: 'I can only help you find your way around the app.', steps: [] };
  }
  // No plan just means the app asks step by step.
  if (!response.parsed_output) return { action: 'plan', say: '', steps: [] };
  return enforcePlanRules(response.parsed_output);
};

// Same screen + same goal + same history gives the same answer, so repeat runs
// (demos, retries) come back instantly. Oldest entry goes first.
const cache = new Map<string, unknown>();
const cached = async <T>(key: string, compute: () => Promise<T>): Promise<{ value: T; hit: boolean }> => {
  if (cache.has(key)) {
    const value = cache.get(key) as T;
    cache.delete(key);
    cache.set(key, value);
    return { value, hit: true };
  }
  const value = await compute();
  cache.set(key, value);
  if (cache.size > CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return { value, hit: false };
};

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
      if (body.length > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });

const send = (res: ServerResponse, status: number, payload: unknown) => {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    // Lets the React Native Web build call it from the browser too.
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
};

const NOT_SIGNED_IN =
  'The guide server was refused by the LLM gateway. Run `ws llm status` (or `ws llm proxy restart`), then restart the server.';

const errorMessage = (error: unknown): { status: number; message: string } => {
  if (error instanceof Anthropic.AuthenticationError) return { status: 500, message: NOT_SIGNED_IN };
  // With no credential at all, the client throws a plain Error before any request.
  if (error instanceof Error && error.message.includes('Could not resolve authentication method')) {
    return { status: 500, message: NOT_SIGNED_IN };
  }
  if (error instanceof Anthropic.NotFoundError) {
    return { status: 500, message: `Model ${MODEL} is not available to this account.` };
  }
  if (error instanceof Anthropic.RateLimitError) {
    return { status: 503, message: 'Rate limited. Try again in a moment.' };
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return { status: 503, message: 'Guide server could not reach the Claude API.' };
  }
  if (error instanceof Anthropic.APIError) {
    return { status: 502, message: `Claude API error ${error.status ?? ''}: ${error.message}` };
  }
  return { status: 500, message: error instanceof Error ? error.message : 'Unknown error' };
};

const readJson = async <T>(
  req: IncomingMessage,
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { message: string } } },
): Promise<{ data: T } | { error: string }> => {
  try {
    const parsed = schema.safeParse(JSON.parse(await readBody(req)));
    return parsed.success ? { data: parsed.data } : { error: parsed.error.message };
  } catch {
    return { error: 'invalid JSON' };
  }
};

const handleNextStep = async (req: IncomingMessage, res: ServerResponse) => {
  const body = await readJson<GuideRequest>(req, GuideRequestSchema);
  if ('error' in body) return send(res, 400, { error: body.error });
  const request = body.data;
  const started = Date.now();
  try {
    const { value: decision, hit } = await cached(`next:${JSON.stringify(request)}`, () => decide(request));
    const target = request.elements.find((element) => element.id === decision.elementId);
    console.log(
      `[${Date.now() - started}ms${hit ? ' cached' : ''}] step "${request.goal}" @ ${request.screen} (${request.elements.length} elements) -> ${decision.action}${target ? ` "${target.label}"` : ''}: ${decision.say}`,
    );
    if (LOG_ELEMENTS) console.log(`    on screen: ${describeElements(request.elements)}`);
    return send(res, 200, decision);
  } catch (error) {
    const { status, message } = errorMessage(error);
    console.error(`[${Date.now() - started}ms] error: ${message}`);
    return send(res, status, { error: message });
  }
};

const handlePlan = async (req: IncomingMessage, res: ServerResponse) => {
  const body = await readJson<PlanRequest>(req, PlanRequestSchema);
  if ('error' in body) return send(res, 400, { error: body.error });
  const request = body.data;
  const started = Date.now();
  try {
    const { value: result, hit } = await cached(`plan:${JSON.stringify(request)}`, () => plan(request));
    console.log(
      `[${Date.now() - started}ms${hit ? ' cached' : ''}] plan "${request.goal}" @ ${request.screen} -> ${result.action}: ${result.steps.map((step) => step.label).join(' > ') || result.say}`,
    );
    return send(res, 200, result);
  } catch (error) {
    const { status, message } = errorMessage(error);
    console.error(`[${Date.now() - started}ms] plan error: ${message}`);
    return send(res, status, { error: message });
  }
};

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true, model: MODEL });
  if (req.method === 'POST' && req.url === '/next-step') return handleNextStep(req, res);
  if (req.method === 'POST' && req.url === '/plan') return handlePlan(req, res);
  if (req.method === 'POST' && req.url === '/log') {
    // Dev-only trace from the app (debugLog in guide-brain.ts).
    try {
      console.log(`    app ${(await readBody(req)).slice(0, 4000)}`);
    } catch {
      // ignore
    }
    return send(res, 204, {});
  }
  return send(res, 404, { error: 'not found' });
});

server.listen(PORT, () => {
  console.log(`Voice Guide server on http://localhost:${PORT} using ${MODEL} via ${backend}`);
});
