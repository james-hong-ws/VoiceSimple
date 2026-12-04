// Voice Guide "brain": the app sends what's on screen, Claude picks the next
// thing to tap. Runs on your Mac; the iOS Simulator reaches it at localhost.
//
//   ant auth login        # once (or set ANTHROPIC_API_KEY)
//   npm start             # in this folder
//
// Swap the model with GUIDE_MODEL, the port with PORT.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  GuideDecisionSchema,
  GuideRequestSchema,
  SYSTEM_PROMPT,
  buildUserMessage,
  enforceRules,
  type GuideDecision,
  type GuideRequest,
} from './guide-logic.ts';

const PORT = Number(process.env.PORT ?? 8787);
const MODEL = process.env.GUIDE_MODEL ?? 'claude-haiku-5-5';
const MAX_BODY_BYTES = 64 * 1024;

const client = new Anthropic();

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
  'Guide server is not signed in. Run `ant auth login` (or set ANTHROPIC_API_KEY) and restart it.';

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

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true, model: MODEL });
  if (req.method !== 'POST' || req.url !== '/next-step') return send(res, 404, { error: 'not found' });

  let request: GuideRequest;
  try {
    const parsed = GuideRequestSchema.safeParse(JSON.parse(await readBody(req)));
    if (!parsed.success) return send(res, 400, { error: parsed.error.message });
    request = parsed.data;
  } catch {
    return send(res, 400, { error: 'invalid JSON' });
  }

  const started = Date.now();
  try {
    const decision = await decide(request);
    const target = request.elements.find((element) => element.id === decision.elementId);
    console.log(
      `[${Date.now() - started}ms] "${request.goal}" @ ${request.screen} (${request.elements.length} elements) -> ${decision.action}${target ? ` "${target.label}"` : ''}: ${decision.say}`,
    );
    return send(res, 200, decision);
  } catch (error) {
    const { status, message } = errorMessage(error);
    console.error(`[${Date.now() - started}ms] error: ${message}`);
    return send(res, status, { error: message });
  }
});

server.listen(PORT, () => {
  console.log(`Voice Guide server on http://localhost:${PORT} using ${MODEL}`);
});
