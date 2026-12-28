import 'dotenv/config';
import dns from 'dns/promises';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const GEMINI_MODEL = 'gemini-4-hydrogen';
const GEMINI_FALLBACK_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

interface FirebaseAppletConfig {
  apiKey: string;
  projectId: string;
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface AuthedRequest extends Request {
  verifiedUser?: VerifiedUser;
}

function loadFirebaseWebConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseWebConfig = loadFirebaseWebConfig();

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function verifyFirebaseAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseWebConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );

    if (!lookupRes.ok) {
      res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
      return;
    }

    const payload = (await lookupRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };

    const userRecord = payload.users?.[0];
    if (!userRecord?.localId) {
      res.status(401).json({ error: 'User account not found.' });
      return;
    }

    if (!userRecord.emailVerified) {
      res.status(403).json({ error: 'Verified email address required for AI operations.' });
      return;
    }

    req.verifiedUser = {
      uid: userRecord.localId,
      email: userRecord.email ?? '',
      emailVerified: Boolean(userRecord.emailVerified),
    };
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to verify authentication session.';
    res.status(500).json({ error: message });
  }
}

function asBoundedStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function extractJsonFromText(rawText: string): Record<string, unknown> {
  const parseCandidate = (candidate: string): Record<string, unknown> => {
    try {
      return JSON.parse(candidate) as Record<string, unknown>;
    } catch {
      const cleaned = candidate.replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(cleaned) as Record<string, unknown>;
    }
  };
  const trimmed = rawText.trim();
  const fenced =
    trimmed.match(/```json\s*([\s\S]*?)```/i) ?? trimmed.match(/```\s*([\s\S]*?)```/);
  if (fenced?.[1]) {
    return parseCandidate(fenced[1].trim());
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return parseCandidate(trimmed.slice(firstBrace, lastBrace + 1));
  }
  return parseCandidate(trimmed);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorStatusCode(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    const rec = err as { status?: unknown; code?: unknown };
    if (typeof rec.status === 'number') return rec.status;
    if (typeof rec.code === 'number') return rec.code;
  }
  return undefined;
}

function extractReadableGeminiMessage(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: { message?: string }; message?: string };
      if (typeof parsed.error?.message === 'string' && parsed.error.message.trim()) {
        return parsed.error.message.trim();
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // ignore JSON parse errors
    }
  }
  return trimmed;
}

function isTransientGeminiError(err: unknown): boolean {
  const status = getErrorStatusCode(err);
  if (status === 404 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (raw.includes('gemini_api_key') || raw.includes('api_key_invalid') || raw.includes('permission_denied')) {
    return false;
  }
  return (
    raw.includes('503') ||
    raw.includes('404') ||
    raw.includes('not_found') ||
    raw.includes('unavailable') ||
    raw.includes('high demand') ||
    raw.includes('overloaded') ||
    raw.includes('resource_exhausted') ||
    raw.includes('429') ||
    raw.includes('deadline_exceeded') ||
    raw.includes('timed out') ||
    raw.includes('timeout') ||
    raw.includes('etimedout') ||
    raw.includes('econnreset') ||
    raw.includes('fetch failed') ||
    raw.includes('network')
  );
}

function withPromiseTimeout<T>(promise: Promise<T>, timeoutMs: number, label = 'Gemini request'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`DEADLINE_EXCEEDED: ${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

let searchGroundingBlockedUntilMs = 0;

function isQuota429Error(err: unknown): boolean {
  const status = getErrorStatusCode(err);
  if (status === 429) return true;
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return raw.includes('429') || raw.includes('resource_exhausted') || raw.includes('quota');
}

async function generateContentWithMeta(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  options?: {
    perAttemptTimeoutMs?: number;
    totalBudgetMs?: number;
    disableLowThinking?: boolean;
    skipRetryOn429?: boolean;
  }
) {
  const requestedModel = typeof params.model === 'string' ? params.model : GEMINI_MODEL;
  const distinctModels = Array.from(new Set([requestedModel, ...GEMINI_FALLBACK_MODELS]));
  const modelSequence =
    distinctModels.length > 1
      ? [distinctModels[0], distinctModels[1], distinctModels[0], distinctModels[1]]
      : [distinctModels[0], distinctModels[0]];
  const baseDelays = [400, 900, 1500];
  const perAttemptTimeoutMs = options?.perAttemptTimeoutMs ?? 20000;
  const totalBudgetMs = options?.totalBudgetMs ?? 45000;
  const startedAt = Date.now();

  let lastErr: unknown;
  for (let attempt = 0; attempt < modelSequence.length; attempt += 1) {
    const elapsed = Date.now() - startedAt;
    const remainingBudget = totalBudgetMs - elapsed;
    if (attempt > 0 && remainingBudget < 5000) {
      break;
    }

    const attemptTimeout =
      attempt === 0
        ? perAttemptTimeoutMs
        : Math.min(perAttemptTimeoutMs, Math.max(8000, remainingBudget));
    const currentConfig = params.config ?? {};
    const configWithThinking =
      options?.disableLowThinking || currentConfig.thinkingConfig
        ? currentConfig
        : {
            ...currentConfig,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          };

    const chosenModel = modelSequence[attempt];
    try {
      const response = await withPromiseTimeout(
        ai.models.generateContent({
          ...params,
          model: chosenModel,
          config: configWithThinking,
        }),
        attemptTimeout,
        `Model ${chosenModel}`
      );
      return {
        response,
        modelUsed: chosenModel,
        usedFallback: chosenModel !== requestedModel,
      };
    } catch (err) {
      lastErr = err;
      if (options?.skipRetryOn429 && isQuota429Error(err)) {
        throw err;
      }
      const canRetry =
        attempt < modelSequence.length - 1 &&
        isTransientGeminiError(err) &&
        Date.now() - startedAt < totalBudgetMs - 4000;
      if (!canRetry) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 180);
      await sleep((baseDelays[attempt] ?? 900) + jitter);
    }
  }
  throw lastErr;
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  options?: {
    perAttemptTimeoutMs?: number;
    totalBudgetMs?: number;
    disableLowThinking?: boolean;
    skipRetryOn429?: boolean;
  }
) {
  const { response } = await generateContentWithMeta(ai, params, options);
  return response;
}

function parseGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const status = getErrorStatusCode(err);
  const readable = extractReadableGeminiMessage(raw);
  const lower = `${raw} ${readable}`.toLowerCase();

  if (raw.includes('GEMINI_API_KEY')) {
    return { status: 503, message: raw };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || status === 403 || raw.includes('403')) {
    return {
      status: 502,
      message: 'Gemini API key is missing or invalid. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (status === 429 || lower.includes('resource_exhausted') || lower.includes('429')) {
    return {
      status: 429,
      message: 'AI rate limit reached. Please wait a few seconds and try again.',
    };
  }
  if (lower.includes('deadline_exceeded') || lower.includes('timed out')) {
    return {
      status: 504,
      message: 'The search took too long to respond. Try requesting fewer leads or click Run again.',
    };
  }
  if (
    status === 503 ||
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      status: 503,
      message: 'AI service is temporarily experiencing high demand (503). Please click Retry in a few seconds.',
    };
  }
  if (err instanceof SyntaxError) {
    return {
      status: 502,
      message: 'AI returned an unexpected response format. Please try again.',
    };
  }
  return { status: 500, message: readable || 'AI generation failed.' };
}

async function createServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'LeadGen AI API' });
  });

  app.post('/api/ai/strategy', verifyFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const companyName = asBoundedStr(body.companyName, 160);
      const companyWebsite = asBoundedStr(body.companyWebsite, 300);
      const industry = asBoundedStr(body.industry, 120);
      const productDescription = asBoundedStr(body.productDescription, 3000);
      const uniqueValueProposition = asBoundedStr(body.uniqueValueProposition, 2000);
      const targetAudience = asBoundedStr(body.targetAudience, 2000);
      const targetLocations = asBoundedStr(body.targetLocations, 1000);
      const idealCustomerDescription = asBoundedStr(body.idealCustomerDescription, 2000);
      const companySize = asBoundedStr(body.companySize, 120);
      const targetDecisionMakers = asBoundedStr(body.targetDecisionMakers, 1000);
      const campaignObjectives = asBoundedStr(body.campaignObjectives, 2000);
      const additionalRequirements = asBoundedStr(body.additionalRequirements, 2000);
      const tone = asBoundedStr(body.tone, 60) || 'Consultative';

      if (!companyName || !industry || !productDescription || !campaignObjectives) {
        res.status(400).json({
          error: 'Missing required onboarding fields (companyName, industry, productDescription, campaignObjectives).',
        });
        return;
      }

      const ai = getGeminiClient();
      const prompt = [
        `Analyze the following B2B client onboarding dossier and build an actionable, structured B2B lead generation campaign strategy.`,
        `Strategic communication preference: ${tone}.`,
        `Important accuracy rule: Do NOT invent or fabricate real people's names, real personal email addresses, or unverified external statistics. Focus strictly on actionable B2B strategy, ICP definition, buyer titles, pain points, qualification criteria, channels, and messaging frameworks.`,
        '',
        `Company Name: ${companyName}`,
        `Website: ${companyWebsite || 'Not provided'}`,
        `Industry: ${industry}`,
        `Product / Service Description: ${productDescription}`,
        `Unique Value Proposition: ${uniqueValueProposition}`,
        `Target Audience: ${targetAudience}`,
        `Target Countries & Locations: ${targetLocations}`,
        `Ideal Customer Description: ${idealCustomerDescription}`,
        `Target Company Size: ${companySize}`,
        `Target Decision-Makers: ${targetDecisionMakers}`,
        `Campaign Objectives: ${campaignObjectives}`,
        `Additional Requirements: ${additionalRequirements || 'None'}`,
      ].join('\n');

      const response = await generateContentWithRetry(ai, {
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Principal B2B Go-To-Market & Revenue Strategist. Produce concise, executive-ready, realistic B2B lead generation strategies grounded exclusively in the provided client brief.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: {
                type: Type.STRING,
                description: 'Concise strategic report title referencing the client company and objective.',
              },
              businessAnalysis: {
                type: Type.STRING,
                description: 'Comprehensive 2-3 paragraph analysis of market positioning, competitive differentiation, and outbound readiness.',
              },
              idealCustomerProfile: {
                type: Type.STRING,
                description: 'Clear 1-2 paragraph Ideal Customer Profile (ICP) narrative covering firmographics, buying triggers, and operational fit.',
              },
              targetIndustries: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '4 to 7 prioritized B2B sub-industries or verticals.',
              },
              companySizeRecommendations: {
                type: Type.STRING,
                description: 'Recommended target company headcount and revenue bands with brief rationale.',
              },
              geographicTargeting: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Prioritized target countries, regions, or metro hubs.',
              },
              decisionMakerJobTitles: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '5 to 8 primary and secondary buyer job titles.',
              },
              customerPainPoints: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '4 to 6 concrete operational or financial pain points the product solves.',
              },
              leadQualificationCriteria: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '5 to 7 objective qualification criteria to score prospects from 0 to 100.',
              },
              recommendedLeadChannels: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 to 5 prioritized outbound and inbound B2B acquisition channels.',
              },
              campaignMessagingAngles: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    angleTitle: { type: Type.STRING },
                    valueHook: { type: Type.STRING },
                    targetPersona: { type: Type.STRING },
                  },
                  required: ['angleTitle', 'valueHook', 'targetPersona'],
                },
                description: '3 distinct messaging angles tailored to specific buyer personas.',
              },
            },
            required: [
              'title',
              'businessAnalysis',
              'idealCustomerProfile',
              'targetIndustries',
              'companySizeRecommendations',
              'geographicTargeting',
              'decisionMakerJobTitles',
              'customerPainPoints',
              'leadQualificationCriteria',
              'recommendedLeadChannels',
              'campaignMessagingAngles',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = extractJsonFromText(rawText);
      res.json({ strategy: parsed });
    } catch (err) {
      const { status, message } = parseGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/recommend-icp', verifyFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      let businessDescription = asBoundedStr(body.businessDescription, 3000);
      const businessWebsite = asBoundedStr(body.businessWebsite, 300);

      if (!businessWebsite && !businessDescription) {
        res.status(400).json({
          error: 'Please enter your website URL or describe your business to find potential targets or ICPs.',
        });
        return;
      }

      // Crawl website if URL provided to auto-extract business offering / product description
      let crawledContext = '';
      let siteCrawlStatus: 'ok' | 'failed' | 'skipped' = businessWebsite ? 'failed' : 'skipped';
      let siteCrawlNote = '';
      if (businessWebsite) {
        const safeWebParsed = await parsePublicUrl(businessWebsite);
        if (!safeWebParsed) {
          siteCrawlNote = 'The website URL could not be validated or reached publicly.';
        } else {
          const crawled = await fetchSafeHtml(safeWebParsed.toString(), 5000);
          if (crawled) {
            const titleMatch = crawled.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
            const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, ' ').trim() : '';
            const metaMatch =
              crawled.html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i) ??
              crawled.html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i) ??
              crawled.html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["']/i);
            const metaDesc = (metaMatch?.[1] ?? '').replace(/\s+/g, ' ').trim();
            const plainBody = crawled.html
              .replace(/<script[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style[\s\S]*?<\/style>/gi, ' ')
              .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 3500);

            if (plainBody.length >= 60 || metaDesc.length >= 20 || title.length >= 6) {
              crawledContext = `Website Title: ${title}\nMeta Description: ${metaDesc}\nPage Text Excerpt: ${plainBody}`;
              siteCrawlStatus = 'ok';
            } else {
              siteCrawlNote =
                'The website returned minimal readable text (it may use JavaScript rendering or bot protection). Add a short business description for sharper ICPs.';
            }
          } else {
            siteCrawlNote =
              'Could not read the live website (it may block automated requests or timed out). Recommendations were estimated from your inputs.';
          }
        }
      }

      if (businessWebsite && crawledContext) {
        businessDescription = businessDescription
          ? `Business Description: ${businessDescription}\n\nWebsite URL: ${businessWebsite}\nLive Crawled Website Data:\n${crawledContext}`
          : `Website URL: ${businessWebsite}\n${crawledContext}`;
      } else if (businessWebsite) {
        businessDescription = businessDescription
          ? `Business Description: ${businessDescription}\nWebsite URL: ${businessWebsite} (Note: live site could not be crawled; rely strictly on the user's description and clearly stay conservative.)`
          : `Website URL: ${businessWebsite} (WARNING: Live crawling failed; infer cautiously from domain name only and keep fit scores conservative.)`;
      } else {
        businessDescription = `Business Description: ${businessDescription}`;
      }

      const ai = getGeminiClient();
      const prompt = [
        'Analyze this business website and description, and recommend the 5 highest-converting Ideal Customer Profiles (ICPs) to target first for lead generation.',
        'Rank them #1 (highest ROI) to #5. Keep EVERY text field ultra-concise, scannable, and free of filler words.',
        'CRITICAL:',
        '- `summary`: 1 short line (max 14 words) stating who they are and what they sell/do. Do NOT repeat `industry` or `companySize`.',
        '- `bestRoleToPitch`: The SINGLE #1 decision-maker title to pitch (e.g. "Head of Retention", "VP of Ecommerce", "Founder").',
        '- `bestRoleReason`: 1 short phrase (max 10 words) explaining why this role buys fastest.',
        '- `secondaryRoles`: 1-2 backup titles.',
        '- `buyingSignals`: 2-3 short tags (2-4 words each, e.g. "Active Shopify store", "Hiring growth lead").',
        '- `whyBestFit`: 1 short phrase (max 10 words) on urgency/budget trigger.',
        '- `outreachAngle`: 1 short hook (max 12 words) for the `bestRoleToPitch`.',
        '- `targetPrompt`: 1 crisp sentence specifying target type, traits, `bestRoleToPitch`, and contact channels for live discovery.',
        '- `recommendedLocations`: comma-separated English country names (default to United States or Global).',
        '',
        `Business Description & Website Data: ${businessDescription}`,
      ].join('\n');

      const { response, usedFallback: icpModelFallback } = await generateContentWithMeta(ai, {
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Principal B2B Go-To-Market Strategist. Output razor-sharp, concise ICP segments with zero marketing fluff or repetitive prose.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              businessSummary: {
                type: Type.STRING,
                description: '1 short sentence (max 14 words) summarizing what the business sells and to whom.',
              },
              recommendedIcps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    icpName: {
                      type: Type.STRING,
                      description: 'Short clear label (e.g. "Shopify Skincare & Supplement Brands").',
                    },
                    fitScore: {
                      type: Type.INTEGER,
                      description: 'Estimated ICP match score from 70 to 99.',
                    },
                    summary: {
                      type: Type.STRING,
                      description: 'Max 14 words: crisp overview of who these buyers are.',
                    },
                    industry: {
                      type: Type.STRING,
                      description: 'Specific vertical/industry label.',
                    },
                    companySize: {
                      type: Type.STRING,
                      description: 'Ideal team size or stage (e.g. "10-50 employees").',
                    },
                    bestRoleToPitch: {
                      type: Type.STRING,
                      description: 'Single #1 best role/job title to pitch.',
                    },
                    bestRoleReason: {
                      type: Type.STRING,
                      description: 'Max 10 words on why this role owns the budget/pain.',
                    },
                    secondaryRoles: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: '1 to 2 backup buyer titles.',
                    },
                    decisionMakerTitles: {
                      type: Type.STRING,
                      description: 'Comma-separated buyer titles starting with bestRoleToPitch.',
                    },
                    recommendedLocations: {
                      type: Type.STRING,
                      description: 'Comma-separated country names (e.g. "United States, United Kingdom").',
                    },
                    whyBestFit: {
                      type: Type.STRING,
                      description: 'Max 10 words on why they convert fast.',
                    },
                    buyingSignals: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: '2 to 3 short buying signals (2-4 words each).',
                    },
                    recommendedChannels: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: '2 to 4 outreach channels (e.g. "Email", "LinkedIn", "Instagram").',
                    },
                    outreachAngle: {
                      type: Type.STRING,
                      description: 'Max 12 words: sharp outreach hook.',
                    },
                    targetPrompt: {
                      type: Type.STRING,
                      description: '1 crisp search prompt sentence for finding matching targets.',
                    },
                  },
                  required: [
                    'icpName',
                    'fitScore',
                    'summary',
                    'industry',
                    'companySize',
                    'bestRoleToPitch',
                    'bestRoleReason',
                    'secondaryRoles',
                    'decisionMakerTitles',
                    'recommendedLocations',
                    'whyBestFit',
                    'buyingSignals',
                    'recommendedChannels',
                    'outreachAngle',
                    'targetPrompt',
                  ],
                },
                description: 'Exactly 5 ranked ICP recommendations ordered from best fit (#1) to #5.',
              },
            },
            required: ['businessSummary', 'recommendedIcps'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = extractJsonFromText(rawText) as {
        businessSummary?: unknown;
        recommendedIcps?: unknown;
      };
      const rawIcps = Array.isArray(parsed.recommendedIcps) ? parsed.recommendedIcps : [];
      const recommendedIcps = rawIcps.slice(0, 5).map((item) => {
        const rec = (item ?? {}) as Record<string, unknown>;
        const rawScore = Number(rec.fitScore);
        const fitScore = Number.isFinite(rawScore)
          ? Math.max(50, Math.min(99, Math.round(rawScore)))
          : 88;
        const bestRoleToPitch =
          asBoundedStr(rec.bestRoleToPitch, 80) ||
          asBoundedStr(rec.decisionMakerTitles, 80).split(',')[0]?.trim() ||
          'Founder / Head of Growth';
        const secondaryRoles = Array.isArray(rec.secondaryRoles)
          ? rec.secondaryRoles
              .map((r) => asBoundedStr(r, 60))
              .filter((r) => r && r.toLowerCase() !== bestRoleToPitch.toLowerCase())
              .slice(0, 2)
          : [];
        const combinedTitles = [bestRoleToPitch, ...secondaryRoles].join(', ');
        return {
          icpName: asBoundedStr(rec.icpName, 100) || 'Best-Fit Buyer Segment',
          fitScore,
          summary: asBoundedStr(rec.summary, 160),
          industry: asBoundedStr(rec.industry, 100) || 'B2B',
          companySize: asBoundedStr(rec.companySize, 80) || '10-100 employees',
          bestRoleToPitch,
          bestRoleReason:
            asBoundedStr(rec.bestRoleReason, 120) ||
            'Owns the KPI and budget for this offer.',
          secondaryRoles,
          decisionMakerTitles:
            asBoundedStr(rec.decisionMakerTitles, 200) || combinedTitles || bestRoleToPitch,
          recommendedLocations:
            asBoundedStr(rec.recommendedLocations, 160) || 'United States',
          whyBestFit: asBoundedStr(rec.whyBestFit, 120),
          buyingSignals: Array.isArray(rec.buyingSignals)
            ? rec.buyingSignals.map((s) => asBoundedStr(s, 55)).filter(Boolean).slice(0, 3)
            : [],
          recommendedChannels: Array.isArray(rec.recommendedChannels)
            ? rec.recommendedChannels.map((c) => asBoundedStr(c, 40)).filter(Boolean).slice(0, 4)
            : ['Website', 'Email', 'LinkedIn'],
          outreachAngle: asBoundedStr(rec.outreachAngle, 140),
          targetPrompt: asBoundedStr(rec.targetPrompt, 360),
        };
      });

      if (recommendedIcps.length === 0) {
        res.status(502).json({ error: 'Could not generate ICP recommendations. Please try adding a bit more detail.' });
        return;
      }

      res.json({
        businessSummary: asBoundedStr(parsed.businessSummary, 600),
        recommendedIcps,
        siteCrawlStatus,
        siteCrawlNote: siteCrawlNote || undefined,
        modelFallback: icpModelFallback,
      });
    } catch (err) {
      const { status, message } = parseGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/outreach', verifyFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const clientName = asBoundedStr(body.clientName, 160);
      const productService = asBoundedStr(body.productService, 2000);
      const campaignName = asBoundedStr(body.campaignName, 200);
      const campaignObjectives = asBoundedStr(body.campaignObjectives, 1500);
      const recipientName = asBoundedStr(body.recipientName, 140);
      const recipientTitle = asBoundedStr(body.recipientTitle, 140);
      const recipientCompany = asBoundedStr(body.recipientCompany, 160);
      const recipientIndustry = asBoundedStr(body.recipientIndustry, 120);
      const recipientLocation = asBoundedStr(body.recipientLocation, 160);
      const tone = asBoundedStr(body.tone, 60) || 'Consultative';
      const outreachLength = asBoundedStr(body.outreachLength, 40) || 'Medium';
      const customInstructions = asBoundedStr(body.customInstructions, 1000);

      if (!clientName || !productService || !recipientCompany) {
        res.status(400).json({
          error: 'Client context and prospect company are required to generate outreach.',
        });
        return;
      }

      const ai = getGeminiClient();
      const prompt = [
        `Generate a B2B outreach package requiring human review prior to sending.`,
        `Sender Client Company: ${clientName}`,
        `Offering / Value Prop: ${productService}`,
        `Campaign: ${campaignName || 'General Outbound'}`,
        `Campaign Objectives: ${campaignObjectives || 'Book qualified discovery call'}`,
        `Prospect Name: ${recipientName || '[First Name]'}`,
        `Prospect Job Title: ${recipientTitle || 'Decision Maker'}`,
        `Prospect Company: ${recipientCompany}`,
        `Prospect Industry: ${recipientIndustry || 'B2B'}`,
        `Prospect Location: ${recipientLocation || 'Target Region'}`,
        `Tone: ${tone}`,
        `Preferred Length: ${outreachLength}`,
        `Additional Context: ${customInstructions || 'None'}`,
        '',
        `Rules: Write natural, spam-free, high-signal B2B copy. Keep LinkedIn connection request under 280 characters. Do not fabricate fake case study numbers or fake metrics unless provided in the context.`,
      ].join('\n');

      const response = await generateContentWithRetry(ai, {
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Senior B2B Sales Copywriter. Write crisp, respectful, personalized outbound messages free of hype, buzzwords, or fabricated claims.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subjectLines: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 concise, non-clickbait B2B email subject lines.',
              },
              coldEmail: {
                type: Type.STRING,
                description: 'Personalized first-touch cold email with clear CTA.',
              },
              linkedInMessage: {
                type: Type.STRING,
                description: 'Concise LinkedIn connection request message (under 280 characters).',
              },
              followUpEmail: {
                type: Type.STRING,
                description: 'Value-add follow-up email meant for 4-5 business days later.',
              },
            },
            required: ['subjectLines', 'coldEmail', 'linkedInMessage', 'followUpEmail'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = extractJsonFromText(rawText);
      res.json({ outreach: parsed });
    } catch (err) {
      const { status, message } = parseGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/ai/qualify-lead', verifyFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const clientContext = asBoundedStr(body.clientContext, 2500);
      const strategyCriteria = asBoundedStr(body.strategyCriteria, 2500);
      const leadCompany = asBoundedStr(body.leadCompany, 160);
      const leadTitle = asBoundedStr(body.leadTitle, 140);
      const leadIndustry = asBoundedStr(body.leadIndustry, 120);
      const leadLocation = asBoundedStr(body.leadLocation, 160);
      const leadNotes = asBoundedStr(body.leadNotes, 1000);

      if (!clientContext || !leadCompany || !leadTitle) {
        res.status(400).json({ error: 'Client context, lead company, and job title are required.' });
        return;
      }

      const ai = getGeminiClient();
      const prompt = [
        `Score how well this B2B prospect fits the client's ICP and qualification criteria.`,
        `Client Context: ${clientContext}`,
        `Qualification Criteria: ${strategyCriteria || 'Standard B2B ICP fit based on industry, seniority, and relevance.'}`,
        `Prospect Company: ${leadCompany}`,
        `Prospect Job Title: ${leadTitle}`,
        `Prospect Industry: ${leadIndustry}`,
        `Prospect Location: ${leadLocation}`,
        `Notes: ${leadNotes || 'None'}`,
      ].join('\n');

      const response = await generateContentWithRetry(ai, {
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction:
            'You are a B2B Lead Qualification Analyst. Evaluate ICP fit objectively on a 0-100 integer scale and explain the reasoning concisely.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              score: {
                type: Type.INTEGER,
                description: 'Integer fit score between 0 and 100.',
              },
              recommendedStatus: {
                type: Type.STRING,
                description: 'One of: New, Qualified, Disqualified.',
              },
              rationale: {
                type: Type.STRING,
                description: '2-3 sentence explanation of strengths and gaps against ICP.',
              },
            },
            required: ['score', 'recommendedStatus', 'rationale'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = extractJsonFromText(rawText) as {
        score?: unknown;
        recommendedStatus?: unknown;
        rationale?: unknown;
      };
      const rawScore = Number(parsed.score);
      const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 50;
      const status =
        parsed.recommendedStatus === 'Qualified' || parsed.recommendedStatus === 'Disqualified'
          ? parsed.recommendedStatus
          : 'New';

      res.json({
        qualification: {
          score,
          recommendedStatus: status,
          rationale: String(parsed.rationale ?? ''),
        },
      });
    } catch (err) {
      const { status, message } = parseGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  const isPrivateIp = (ip: string): boolean => {
    if (!net.isIP(ip)) return true;
    if (net.isIPv4(ip)) {
      const parts = ip.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.')
    );
  };

  const parsePublicUrl = async (candidate: string): Promise<URL | null> => {
    const s = candidate.trim();
    if (!s) return null;
    try {
      const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      const host = u.hostname.toLowerCase();
      if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        net.isIP(host)
      ) {
        return null;
      }
      const resolved = await dns.lookup(host, { all: true }).catch(() => []);
      if (resolved.length === 0) return null;
      if (resolved.some((r) => isPrivateIp(r.address))) return null;
      return u;
    } catch {
      return null;
    }
  };

  const fetchSafeHtml = async (
    targetUrl: string,
    timeoutMs = 4200
  ): Promise<{ finalUrl: string; html: string } | null> => {
    try {
      const parsed = await parsePublicUrl(targetUrl);
      if (!parsed) return null;
      const resp = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (!resp.ok) return null;
      const finalParsed = await parsePublicUrl(resp.url || parsed.toString());
      if (!finalParsed) return null;
      const ctype = (resp.headers.get('content-type') || '').toLowerCase();
      if (
        ctype &&
        !ctype.includes('text/html') &&
        !ctype.includes('application/xhtml') &&
        !ctype.includes('text/plain') &&
        !ctype.includes('xml')
      ) {
        return null;
      }
      const raw = await resp.text();
      return { finalUrl: finalParsed.toString(), html: raw.slice(0, 260000) };
    } catch {
      return null;
    }
  };

  const MULTI_PART_PUBLIC_SUFFIXES = new Set([
    'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk',
    'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au', 'asn.au',
    'co.nz', 'net.nz', 'org.nz', 'govt.nz', 'ac.nz',
    'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp',
    'co.in', 'net.in', 'org.in', 'gen.in', 'firm.in', 'ind.in', 'ac.in',
    'com.br', 'net.br', 'org.br', 'gov.br',
    'com.mx', 'org.mx', 'gob.mx', 'net.mx',
    'com.ar', 'net.ar', 'org.ar',
    'co.za', 'org.za', 'net.za', 'gov.za',
    'com.sg', 'net.sg', 'org.sg', 'edu.sg',
    'com.hk', 'org.hk', 'net.hk', 'edu.hk',
    'co.kr', 'or.kr', 'ne.kr', 'go.kr',
    'com.tr', 'org.tr', 'net.tr',
    'com.cn', 'net.cn', 'org.cn', 'gov.cn',
    'com.tw', 'org.tw', 'net.tw',
    'co.il', 'org.il', 'net.il',
    'co.id', 'or.id', 'web.id',
    'com.ph', 'org.ph', 'com.my', 'org.my', 'com.vn', 'com.eg', 'com.sa', 'co.ae',
    'com.ua', 'com.pl', 'com.pt', 'com.es', 'co.th', 'com.co', 'com.pe', 'com.cl',
    'eu.com', 'uk.com', 'us.com', 'de.com', 'in.net',
  ]);

  const getRootDomain = (host: string): string => {
    const clean = host.trim().toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
    const parts = clean.split('.').filter(Boolean);
    if (parts.length <= 2) return parts.join('.');
    const lastTwo = parts.slice(-2).join('.');
    if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return lastTwo;
  };

  const mxCache = new Map<string, { status: 'valid' | 'no_mx' | 'unknown'; expiresAt: number }>();

  const verifyEmailMx = async (
    email: string
  ): Promise<'valid' | 'no_mx' | 'unknown' | 'not_checked'> => {
    const clean = email.trim().toLowerCase();
    const atIdx = clean.lastIndexOf('@');
    if (atIdx <= 0) return 'not_checked';
    const domain = clean.slice(atIdx + 1).replace(/\.+$/, '');
    if (!domain || !domain.includes('.')) return 'no_mx';

    const cached = mxCache.get(domain);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.status;
    }

    let status: 'valid' | 'no_mx' | 'unknown' = 'unknown';
    try {
      const mxRecords = await withPromiseTimeout(dns.resolveMx(domain), 2000, 'MX lookup');
      const activeMx = mxRecords.filter((r) => Boolean(r.exchange && r.exchange.trim() !== ''));
      if (activeMx.length > 0) {
        status = 'valid';
      } else {
        status = 'no_mx';
      }
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'ENOTFOUND' || code === 'NXDOMAIN') {
        status = 'no_mx';
      } else if (code === 'ENODATA') {
        // RFC 5321 fallback: check A record if no MX record exists
        try {
          const ipv4 = await withPromiseTimeout(dns.resolve4(domain), 1500, 'A lookup');
          status = ipv4.length > 0 ? 'valid' : 'no_mx';
        } catch (aErr) {
          const aCode = (aErr as { code?: string })?.code ?? '';
          status = aCode === 'ENOTFOUND' || aCode === 'ENODATA' ? 'no_mx' : 'unknown';
        }
      } else {
        status = 'unknown';
      }
    }

    if (mxCache.size > 500) {
      const firstKey = mxCache.keys().next().value;
      if (firstKey) mxCache.delete(firstKey);
    }
    mxCache.set(domain, { status, expiresAt: Date.now() + 15 * 60 * 1000 });
    return status;
  };

  const verifyFullNameInText = (fullName: string, corpus: string): boolean => {
    const clean = fullName
      .replace(/\b(mr|mrs|ms|mx|dr|prof|ceo|cto|cmo|cfo|coo|founder|co-founder)\.?/gi, ' ')
      .trim();
    const tokens = clean
      .toLowerCase()
      .split(/[^a-zÀ-ÿ0-9'-]+/i)
      .map((t) => t.replace(/^['-]+|['-]+$/g, ''))
      .filter((t) => t.length >= 2);
    if (tokens.length === 0) return false;
    const hay = corpus.toLowerCase();
    const hasWord = (tok: string): boolean => {
      const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|[^a-zÀ-ÿ0-9])${esc}(?:$|[^a-zÀ-ÿ0-9])`, 'i').test(hay);
    };
    if (tokens.length === 1) {
      return tokens[0].length >= 4 && hasWord(tokens[0]);
    }
    return hasWord(tokens[0]) && hasWord(tokens[tokens.length - 1]);
  };

  const verifyPhoneInText = (phone: string, corpus: string): boolean => {
    const targetDigits = phone.replace(/[^\d]/g, '');
    if (targetDigits.length < 7 || targetDigits.length > 15) return false;
    const candidates = corpus.match(/[+]?[\d][\d\s().\-]{5,22}[\d]/g) ?? [];
    for (const raw of candidates) {
      const d = raw.replace(/[^\d]/g, '');
      if (d === targetDigits) return true;
      if (targetDigits.length >= 10 && d.length >= 10 && d.slice(-10) === targetDigits.slice(-10)) {
        return true;
      }
    }
    return false;
  };

  const EXCLUDED_SUPPORT_LOCAL_PARTS = new Set([
    'help', 'support', 'customerservice', 'customer-service', 'customer_service',
    'customersupport', 'customer-support', 'customer_support', 'clientcare',
    'care', 'service', 'services', 'ticket', 'tickets', 'helpdesk', 'techsupport',
    'noreply', 'no-reply', 'donotreply', 'do-not-reply', 'mailer-daemon',
    'postmaster', 'webmaster', 'hostmaster', 'abuse', 'dmca', 'copyright',
    'vuln', 'bugbounty', 'billing', 'accounts', 'accounting', 'invoice', 'invoices',
    'feedback', 'unsubscribe', 'notifications', 'notification', 'alerts', 'alert',
    'automated', 'bot', 'system', 'test', 'example', 'order', 'orders', 'returns',
    'refund', 'refunds', 'shipping', 'delivery', 'status', 'admissions', 'appointments',
    'reservation', 'reservations', 'info', 'general', 'enquiry', 'enquiries',
    'inquiry', 'inquiries', 'admin', 'administrator', 'reception', 'frontdesk',
    'mail', 'email', 'you', 'yourname', 'user', 'name', 'johndoe', 'janedoe',
    'newsletter', 'concierge', 'root', 'bounce', 'daemon', 'errors', 'error',
    'spam', 'security-alerts', 'devnull', 'null', 'undisclosed',
  ]);

  const THIRD_PARTY_VENDOR_DOMAINS = new Set([
    'shopify.com', 'squarespace.com', 'wordpress.org', 'wordpress.com', 'wix.com',
    'godaddy.com', 'cloudflare.com', 'hubspot.com', 'mailchimp.com', 'klaviyo.com',
    'stripe.com', 'intercom.io', 'zendesk.com', 'freshdesk.com', 'gravatar.com',
    'amazonaws.com', 'googleapis.com', 'schema.org', 'w3.org', 'placeholder.com',
    'webflow.com', 'shopifypreview.com', 'myshopify.com', 'typeform.com',
  ]);

  const ROLE_COMPANY_LOCAL_PARTS = new Map<string, number>([
    ['ceo', 58], ['founder', 58], ['founders', 58], ['coo', 54], ['cto', 54],
    ['cmo', 52], ['cfo', 52], ['cro', 54], ['cio', 50], ['ciso', 50],
    ['president', 50], ['exec', 50], ['executive', 50], ['leadership', 50],
    ['management', 46], ['board', 45], ['managing', 46],
    ['partnerships', 48], ['partner', 48], ['partners', 48], ['bd', 48],
    ['bizdev', 48], ['business', 44], ['growth', 46], ['enterprise', 46],
    ['sales', 44], ['commercial', 44], ['revenue', 44], ['deals', 44],
    ['alliances', 44], ['solutions', 40], ['ventures', 42], ['ir', 42],
    ['investors', 42], ['investor', 42], ['finance', 34], ['procurement', 38],
    ['merchants', 50], ['merchant', 50], ['wholesale', 48], ['vendors', 46],
    ['vendor', 46], ['retail', 42], ['stores', 40], ['store', 38], ['shop', 34],
    ['studio', 32], ['design', 30], ['dev', 28], ['engineering', 28], ['ops', 30],
    ['collab', 50], ['collabs', 50], ['sponsors', 50], ['sponsorship', 50],
    ['sponsorships', 50], ['booking', 48], ['bookings', 48], ['creator', 48],
    ['creators', 48], ['mgmt', 48], ['agency', 46], ['brand', 44], ['editorial', 36],
    ['marketing', 34], ['press', 32], ['media', 32], ['pr', 32],
    ['team', 30], ['hello', 28], ['contact', 26], ['contactus', 26],
    ['office', 22], ['community', 24], ['events', 22], ['hi', 20], ['hey', 20],
    ['legal', 26], ['privacy', 24], ['gdpr', 24], ['dpo', 24], ['compliance', 24],
    ['security', 24], ['infosec', 24], ['hr', 20], ['talent', 40],
    ['careers', 18], ['jobs', 18], ['recruiting', 18], ['recruitment', 18],
  ]);

  const isNoiseEmail = (em: string, companyRootDomain = ''): boolean => {
    const lower = em.trim().toLowerCase();
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(lower)) return true;
    const [local, domain] = lower.split('@');
    if (!local || !domain || local.length > 48) return true;
    if (/\.(png|jpe?g|gif|svg|webp|css|js|ico|woff2?|ttf|map)$/i.test(lower)) return true;
    const emailRoot = getRootDomain(domain);
    if (
      domain.includes('example.') ||
      domain.includes('sentry.io') ||
      domain.includes('wixpress.com') ||
      domain.includes('noreply.github.com') ||
      domain === 'company.com' ||
      domain === 'domain.com' ||
      domain === 'email.com' ||
      domain === 'yourcompany.com' ||
      domain === 'acme.com' ||
      domain === 'test.com' ||
      (companyRootDomain &&
        emailRoot !== companyRootDomain &&
        THIRD_PARTY_VENDOR_DOMAINS.has(emailRoot))
    ) {
      return true;
    }
    if (/^[0-9a-f]{18,}$/i.test(local)) return true;
    return false;
  };

  const classifyEmail = (
    em: string,
    _companyRootDomain: string,
    knownPersonTokens: Set<string> = new Set(),
    isAuthorProfile = false
  ): 'personal' | 'business_desk' | 'excluded_generic' => {
    const lower = em.trim().toLowerCase();
    const [rawLocal = ''] = lower.split('@');
    const baseLocal = rawLocal.split('+')[0];
    if (
      EXCLUDED_SUPPORT_LOCAL_PARTS.has(baseLocal) ||
      /^(support|help|noreply|no-reply|donotreply|billing|abuse|order|orders|returns|refunds|shipping|delivery|admin|webmaster|postmaster|newsletter)[._-]?[0-9]*$/.test(
        baseLocal
      ) ||
      /(support|helpdesk|noreply|donotreply|billing|inquir|enquir|feedback|unsubscribe)$/.test(
        baseLocal
      )
    ) {
      return 'excluded_generic';
    }
    const strippedDigits = baseLocal.replace(/[0-9]+$/, '');
    if (
      ROLE_COMPANY_LOCAL_PARTS.has(baseLocal) ||
      ROLE_COMPANY_LOCAL_PARTS.has(strippedDigits) ||
      /^(ceo|founder|founders|partnerships|partner|bd|bizdev|sales|enterprise|growth|business|merchants|merchant|wholesale|vendors|vendor|collab|collabs|sponsors|sponsorship|sponsorships|booking|bookings|creator|creators|mgmt|agency|brand|editorial|talent|press|media|legal|privacy|gdpr|security|careers|jobs|hr|team|hello|contact|office|studio|shop|store|marketing|dev|ops)[._-]/.test(
        baseLocal
      )
    ) {
      return 'business_desk';
    }
    // Conservative personal classification: only label as personal when pattern or provenance supports it
    if (isAuthorProfile) {
      return 'personal';
    }
    if (/^[a-z]{2,20}[._-][a-z]{2,20}$/.test(baseLocal)) {
      return 'personal';
    }
    if (knownPersonTokens.size > 0) {
      const localTokens = baseLocal.split(/[._-]/).filter((t) => t.length >= 2);
      if (localTokens.some((t) => knownPersonTokens.has(t))) {
        return 'personal';
      }
    }
    return 'business_desk';
  };

  const scoreEmailForDomain = (em: string, companyRootDomain: string): number => {
    const [rawLocal = '', domain = ''] = em.split('@');
    const baseLocal = rawLocal.split('+')[0];
    let s = 0;
    if (companyRootDomain && (domain === companyRootDomain || domain.endsWith(`.${companyRootDomain}`))) {
      s += 50;
    }
    const roleScore = ROLE_COMPANY_LOCAL_PARTS.get(baseLocal);
    if (roleScore !== undefined) {
      s += roleScore;
    } else if (/^[a-z]+[._][a-z]+$/.test(baseLocal)) {
      s += 35;
    } else if (/^[a-z]{2,14}$/.test(baseLocal)) {
      s += 25;
    }
    return s;
  };

  const decodeCfEmail = (hex: string): string => {
    if (!/^[0-9a-fA-F]{6,}$/.test(hex) || hex.length % 2 !== 0) return '';
    const key = parseInt(hex.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i < hex.length; i += 2) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    }
    return out.trim().toLowerCase();
  };

  const normalizePersonalLinkedIn = (rawUrl: string): string => {
    try {
      const decoded = rawUrl
        .replace(/\\u002f/gi, '/')
        .replace(/\\\//g, '/')
        .trim();
      const u = new URL(/^https?:\/\//i.test(decoded) ? decoded : `https://${decoded}`);
      const host = u.hostname.toLowerCase();
      if (!host.endsWith('linkedin.com')) return '';
      const match = u.pathname.match(/^\/in\/([a-zA-Z0-9._%\-]{2,120})/i);
      if (!match) return '';
      const slug = match[1].replace(/[.,;:!?)]+$/, '');
      if (!slug || slug.length < 2) return '';
      return `https://www.linkedin.com/in/${slug}`;
    } catch {
      return '';
    }
  };

  const normalizeCompanyLinkedIn = (rawUrl: string): string => {
    try {
      const decoded = rawUrl
        .replace(/\\u002f/gi, '/')
        .replace(/\\\//g, '/')
        .trim();
      const u = new URL(/^https?:\/\//i.test(decoded) ? decoded : `https://${decoded}`);
      const host = u.hostname.toLowerCase();
      if (!host.endsWith('linkedin.com')) return '';
      const match = u.pathname.match(/^\/company\/([a-zA-Z0-9._%\-]{2,120})/i);
      if (!match) return '';
      const slug = match[1].replace(/[.,;:!?)]+$/, '');
      if (!slug || slug.length < 2) return '';
      return `https://www.linkedin.com/company/${slug}`;
    } catch {
      return '';
    }
  };

  const normalizeInstagramUrl = (raw: string): string => {
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (!/(^|\.)instagram\.com$/i.test(u.hostname)) return '';
      const seg = u.pathname.split('/').filter(Boolean)[0] ?? '';
      if (
        !seg ||
        /^(p|reel|reels|stories|explore|accounts|about|legal|privacy|developer|tv|direct)$/i.test(seg) ||
        !/^[a-zA-Z0-9._]{1,30}$/.test(seg)
      ) {
        return '';
      }
      return `https://www.instagram.com/${seg}/`;
    } catch {
      return '';
    }
  };

  const normalizeTikTokUrl = (raw: string): string => {
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      if (!/(^|\.)tiktok\.com$/i.test(u.hostname)) return '';
      const seg = u.pathname.split('/').filter(Boolean)[0] ?? '';
      if (!seg.startsWith('@') || seg.length < 3 || !/^@[a-zA-Z0-9._]{2,30}$/.test(seg)) {
        return '';
      }
      return `https://www.tiktok.com/${seg}`;
    } catch {
      return '';
    }
  };

  const BIO_HUB_DOMAINS = new Set([
    'linktr.ee',
    'bento.me',
    'beacons.ai',
    'bio.link',
    'linkin.bio',
    'gitbook.io',
  ]);

  const extractFromHtml = (html: string, baseOrigin: string, companyRootDomain = '') => {
    const emails = new Set<string>();
    const personalLinkedIn = new Set<string>();
    const companyLinkedIn = new Set<string>();
    const instagramUrls = new Set<string>();
    const tiktokUrls = new Set<string>();
    const teamLinks = new Set<string>();
    const contactLinks = new Set<string>();
    const bioHubLinks = new Set<string>();
    const jsonLdNotes: string[] = [];
    const linkedInContextNotes: string[] = [];

    const recordSocialUrl = (rawUrl: string, contextHint = '') => {
      const p = normalizePersonalLinkedIn(rawUrl);
      if (p) {
        personalLinkedIn.add(p);
        if (contextHint) {
          linkedInContextNotes.push(`${contextHint} -> ${p}`);
        }
        return;
      }
      const c = normalizeCompanyLinkedIn(rawUrl);
      if (c) {
        companyLinkedIn.add(c);
        return;
      }
      const ig = normalizeInstagramUrl(rawUrl);
      if (ig) {
        instagramUrls.add(ig);
        return;
      }
      const tt = normalizeTikTokUrl(rawUrl);
      if (tt) {
        tiktokUrls.add(tt);
      }
    };

    const cfRegex = /data-cfemail=["']([0-9a-fA-F]+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = cfRegex.exec(html)) !== null) {
      const decoded = decodeCfEmail(m[1]);
      if (decoded && !isNoiseEmail(decoded)) {
        emails.add(decoded);
      }
    }

    const ldRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    while ((m = ldRegex.exec(html)) !== null) {
      const block = m[1].trim();
      if (!block || block.length > 40000) continue;
      try {
        const parsed = JSON.parse(block) as unknown;
        const walk = (node: unknown, depth = 0) => {
          if (!node || depth > 6) return;
          if (Array.isArray(node)) {
            node.slice(0, 30).forEach((item) => walk(item, depth + 1));
            return;
          }
          if (typeof node === 'object') {
            const rec = node as Record<string, unknown>;
            const personLabel =
              rec['@type'] === 'Person' && typeof rec.name === 'string'
                ? `${rec.name}${typeof rec.jobTitle === 'string' ? ` (${rec.jobTitle})` : ''}`
                : '';
            if (personLabel) {
              jsonLdNotes.push(`Person: ${personLabel}`);
            }
            for (const val of Object.values(rec)) {
              if (typeof val === 'string') {
                if (val.includes('@') && !isNoiseEmail(val)) {
                  emails.add(val.toLowerCase());
                }
                if (/(?:linkedin\.com|instagram\.com|tiktok\.com)\//i.test(val)) {
                  recordSocialUrl(val, personLabel);
                }
              } else {
                walk(val, depth + 1);
              }
            }
          }
        };
        walk(parsed);
      } catch {
        // ignore malformed JSON-LD
      }
    }

    const mailtoRegex = /(?:href=["']mailto:|mailto%3A)([^"'?#\s>&]+)/gi;
    while ((m = mailtoRegex.exec(html)) !== null) {
      const em = decodeURIComponent(m[1]).trim().toLowerCase();
      if (!isNoiseEmail(em, companyRootDomain)) emails.add(em);
    }

    const normalizedForScan = html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/\\u002f/gi, '/')
      .replace(/\\\//g, '/')
      .replace(/\\u0040|&#64;|&#x40;/gi, '@')
      .replace(/&#46;|&#x2e;/gi, '.');

    // Strip scripts and noscript before running email regex so plugin/theme author emails inside JS code are ignored
    const plainText = normalizedForScan
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim();

    const emailRegex = /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;
    while ((m = emailRegex.exec(plainText)) !== null) {
      const em = m[1].toLowerCase();
      if (!isNoiseEmail(em, companyRootDomain)) emails.add(em);
    }
    const atWordRegex = /\b([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\))\s*([a-zA-Z0-9.-]+)\s*(?:\.|\[dot\]|\(dot\))\s*([a-zA-Z]{2,})\b/gi;
    while ((m = atWordRegex.exec(plainText)) !== null) {
      const em = `${m[1]}@${m[2]}.${m[3]}`.toLowerCase();
      if (!isNoiseEmail(em, companyRootDomain)) emails.add(em);
    }

    const liRawRegex = /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:in|company)\/[a-zA-Z0-9._%\-]+/gi;
    while ((m = liRawRegex.exec(normalizedForScan)) !== null) {
      const idx = m.index;
      const nearby = normalizedForScan
        .slice(Math.max(0, idx - 160), Math.min(normalizedForScan.length, idx + m[0].length + 120))
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      recordSocialUrl(m[0], nearby.slice(0, 140));
    }

    const igRawRegex = /https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9._]{1,30}/gi;
    while ((m = igRawRegex.exec(normalizedForScan)) !== null) {
      recordSocialUrl(m[0]);
    }

    const ttRawRegex = /https?:\/\/(?:www\.)?tiktok\.com\/@[a-zA-Z0-9._]{2,30}/gi;
    while ((m = ttRawRegex.exec(normalizedForScan)) !== null) {
      recordSocialUrl(m[0]);
    }

    const bioHubRawRegex = /https?:\/\/(?:www\.)?(?:linktr\.ee|beacons\.ai|bento\.me|bio\.link|linkin\.bio)\/[a-zA-Z0-9._-]+/gi;
    while ((m = bioHubRawRegex.exec(normalizedForScan)) !== null) {
      bioHubLinks.add(m[0]);
    }

    const hrefRegex = /href=["']([^"'#\s>]+)["']/gi;
    while ((m = hrefRegex.exec(html)) !== null) {
      const rawHref = m[1].trim();
      if (/(?:linkedin\.com\/(?:in|company)\/|instagram\.com\/|tiktok\.com\/@)/i.test(rawHref)) {
        recordSocialUrl(rawHref);
      }
      try {
        const abs = new URL(rawHref, baseOrigin);
        const hostClean = abs.hostname.toLowerCase().replace(/^www\./, '');
        if (abs.origin === baseOrigin) {
          const p = abs.pathname.toLowerCase();
          if (
            /(^|\/)(team|our-team|leadership|people|founders|co-founders|executive|executives|management|about|about-us|company|who-we-are|contributors|board)(\/|$)/.test(
              p
            )
          ) {
            teamLinks.add(abs.toString());
          } else if (
            /(^|\/)(partners|partnerships|wholesale|merchants|contact|contact-us|get-in-touch|connect|reach-out|sales|enterprise|press|media|imprint|legal|privacy|security|careers)(\/|$)/.test(
              p
            )
          ) {
            contactLinks.add(abs.toString());
          }
        } else if (
          BIO_HUB_DOMAINS.has(hostClean) ||
          (companyRootDomain && hostClean === `docs.${companyRootDomain}`)
        ) {
          bioHubLinks.add(abs.toString());
        }
      } catch {
        // ignore
      }
    }

    return {
      emails: Array.from(emails),
      personalLinkedIn: Array.from(personalLinkedIn),
      companyLinkedIn: Array.from(companyLinkedIn),
      instagramUrls: Array.from(instagramUrls),
      tiktokUrls: Array.from(tiktokUrls),
      teamLinks: Array.from(teamLinks),
      contactLinks: Array.from(contactLinks),
      bioHubLinks: Array.from(bioHubLinks),
      jsonLdNotes,
      linkedInContextNotes,
      plainText,
    };
  };

  const resolveDomainViaClearbit = async (companyName: string): Promise<URL | null> => {
    const clean = companyName.trim();
    if (clean.length < 2) return null;
    try {
      const cbResp = await fetch(
        `https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(clean)}`,
        { signal: AbortSignal.timeout(2200) }
      );
      if (!cbResp.ok) return null;
      const suggestions = (await cbResp.json()) as Array<{ name?: string; domain?: string }>;
      const normTarget = clean.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (normTarget.length < 2) return null;
      const exact = suggestions.find(
        (s) => s.domain && (s.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') === normTarget
      );
      const strictPrefix = suggestions.find((s) => {
        if (!s.domain || !s.name) return false;
        const n = s.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        const shorter = Math.min(n.length, normTarget.length);
        if (shorter < 5) return false;
        const domLabel = getRootDomain(s.domain).split('.')[0]?.replace(/[^a-z0-9]/g, '') ?? '';
        const wordMatch =
          s.name.toLowerCase().split(/[^a-z0-9]+/)[0] === clean.toLowerCase().split(/[^a-z0-9]+/)[0];
        return (
          (n.startsWith(normTarget) || normTarget.startsWith(n)) &&
          (domLabel === normTarget || wordMatch)
        );
      });
      const matched = exact ?? strictPrefix;
      if (!matched?.domain) return null;
      return await parsePublicUrl(`https://${matched.domain}`);
    } catch {
      return null;
    }
  };

  const cleanTargetCompanyName = (rawName: string, locationStr: string): string => {
    let cleaned = rawName.trim();
    const locTokens = locationStr
      .split(/[,/|·]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const commonCountrySuffixes = [
      'USA', 'U.S.', 'US', 'UK', 'U.K.', 'UAE', 'United States', 'United Kingdom',
      'Canada', 'Germany', 'France', 'Australia', 'Netherlands', 'Spain', 'Italy',
      'India', 'Singapore', 'Brazil', 'Mexico', 'Japan', 'Global',
      ...locTokens,
    ];
    for (const token of commonCountrySuffixes) {
      const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      cleaned = cleaned
        .replace(new RegExp(`\\s*[\\(\\[]\\s*${escaped}\\s*[\\)\\]]\\s*$`, 'i'), '')
        .replace(new RegExp(`\\s*[-|,]\\s*${escaped}\\s*$`, 'i'), '');
    }
    return cleaned.trim().slice(0, 160);
  };

  app.post('/api/ai/discover-prospects', verifyFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const routeStartedAt = Date.now();
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const industry = asBoundedStr(body.industry, 160);
      const locations = asBoundedStr(body.locations, 300);
      const companySize = asBoundedStr(body.companySize, 120);
      const rawKeywords = asBoundedStr(body.keywords, 1000);
      const decisionMakerTitles = asBoundedStr(body.decisionMakerTitles, 500);
      const excludeCriteria = asBoundedStr(body.excludeCriteria, 400);
      const rawCount = Number(body.count ?? 10);
      const count = Math.max(1, Number.isFinite(rawCount) ? Math.round(rawCount) : 10);
      const candidateCount = Math.max(count + 6, Math.ceil(count * 1.6));
      const excludeCompanyNames = Array.isArray(body.excludeCompanyNames)
        ? body.excludeCompanyNames
            .map((v) => asBoundedStr(v, 140))
            .filter(Boolean)
            .slice(0, 400)
        : [];
      const excludeDomains = Array.isArray(body.excludeDomains)
        ? body.excludeDomains
            .map((v) => asBoundedStr(v, 160).toLowerCase())
            .filter(Boolean)
            .slice(0, 400)
        : [];

      if ((!industry && !rawKeywords) || !locations) {
        res.status(400).json({
          error: 'Target description and target locations are required to search.',
        });
        return;
      }

      const keywords =
        rawKeywords ||
        `Targets in ${industry || 'the specified niche'} located in ${locations || 'Global'}`;
      const distinctIndustry =
        industry &&
        industry.toLowerCase() !== keywords.toLowerCase() &&
        !keywords.toLowerCase().startsWith(industry.toLowerCase())
          ? industry
          : '';
      const cleanTitles =
        decisionMakerTitles &&
        decisionMakerTitles.toLowerCase() !== 'extracted from target description'
          ? decisionMakerTitles
          : '';
      const primaryPreferredTitle = cleanTitles.split(/[,;|/]+/)[0]?.trim() || '';

      const queryCorpus = `${distinctIndustry} ${keywords}`.toLowerCase();
      const mentionsCreatorTerm =
        /\b(creator|creators|influencer|influencers|ugc|tiktoker|tiktokers|instagrammer|instagrammers|youtuber|youtubers|streamer|podcaster|kol)\b/i.test(
          queryCorpus
        );
      const mentionsCompanyTerm =
        /\b(compan|agenc|firm|studio|startup|brand|saas|software|business|clinic|store|shop|merchant|merchants|ecommerce|e-commerce|retail|retailer|seller|wholesale|dtc|d2c|enterprise|b2b)\b/i.test(
          queryCorpus
        );
      const isCreatorOnlyQuery = mentionsCreatorTerm && !mentionsCompanyTerm;
      const isGlobalTarget = /\b(global|worldwide|any country|international)\b/i.test(locations);

      const ai = getGeminiClient();

      const AGGREGATOR_HOSTS = new Set([
        'clutch.co', 'g2.com', 'capterra.com', 'trustpilot.com', 'crunchbase.com',
        'medium.com', 'substack.com', 'wikipedia.org', 'en.wikipedia.org', 'yelp.com',
        'forbes.com', 'businessinsider.com', 'techcrunch.com', 'reddit.com',
        'pinterest.com', 'builtin.com', 'goodfirms.co', 'sortlist.com', 'upcity.com',
        'designrush.com', 'zoominfo.com', 'apollo.io', 'rocketreach.co', 'dnb.com',
        'glassdoor.com', 'indeed.com', 'etsy.com', 'amazon.com', 'ebay.com',
        'facebook.com', 'x.com', 'twitter.com', 'youtube.com',
      ]);

      const isAggregatorOrDirectoryUrl = (rawUrl: string): boolean => {
        try {
          const u = new URL(rawUrl);
          const host = u.hostname.toLowerCase().replace(/^www\./, '');
          const root = getRootDomain(host);
          if (AGGREGATOR_HOSTS.has(host) || AGGREGATOR_HOSTS.has(root)) {
            return true;
          }
          if (host === 'shopify.com' && u.pathname.toLowerCase().startsWith('/blog')) {
            return true;
          }
          if (host === 'linkedin.com' && /^\/(pulse|posts|learning|jobs)\b/i.test(u.pathname)) {
            return true;
          }
          return false;
        } catch {
          return false;
        }
      };

      const sanitizeDiscoveryUrl = (val: unknown): string => {
        const s = typeof val === 'string' ? val.trim() : '';
        if (!s) return '';
        try {
          const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
          const host = u.hostname.toLowerCase();
          if (
            host === 'example.com' ||
            host.endsWith('.example.com') ||
            host === 'domain.com' ||
            host === 'website.com' ||
            host === 'google.com' ||
            host === 'www.google.com' ||
            host.includes('vertexaisearch.cloud.google.com')
          ) {
            return '';
          }
          if (/(^|\.)tiktok\.com$/i.test(host)) {
            return normalizeTikTokUrl(u.toString());
          }
          if (/(^|\.)instagram\.com$/i.test(host)) {
            return normalizeInstagramUrl(u.toString());
          }
          if (/(^|\.)linkedin\.com$/i.test(host)) {
            const pLi = normalizePersonalLinkedIn(u.toString());
            if (pLi) return pLi;
            const cLi = normalizeCompanyLinkedIn(u.toString());
            if (cLi) return cLi;
            return '';
          }
          if (isAggregatorOrDirectoryUrl(u.toString())) {
            return '';
          }
          u.hash = '';
          return u.toString();
        } catch {
          return '';
        }
      };

      const isDedicatedChannelHostUrl = (rawUrl: string): boolean => {
        if (!rawUrl) return false;
        try {
          const h = new URL(rawUrl).hostname.toLowerCase();
          return /(^|\.)(linkedin\.com|instagram\.com|tiktok\.com)$/i.test(h);
        } catch {
          return false;
        }
      };

      const extractGroundingSources = (
        response: Awaited<ReturnType<typeof generateContentWithRetry>>
      ): Array<{ title: string; uri: string }> => {
        const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const out: Array<{ title: string; uri: string }> = [];
        for (const chunk of chunks) {
          const web = (chunk as { web?: { uri?: string; title?: string } }).web;
          const rawUri = typeof web?.uri === 'string' ? web.uri.trim() : '';
          if (!rawUri) continue;
          const cleanUri = sanitizeDiscoveryUrl(rawUri);
          if (!cleanUri) continue;
          const title = asBoundedStr(web?.title, 120) || cleanUri;
          out.push({ title, uri: cleanUri });
        }
        return out;
      };

      const buildSearchRulesBlock = (targetQty: number) => [
        `Find ${targetQty} distinct, real, currently operating targets matching this exact sales request:`,
        ...(distinctIndustry ? [`- Focus / Niche: ${distinctIndustry}`] : []),
        `- Request: ${keywords}`,
        `- Target Countries: ${locations}`,
        ...(companySize && companySize.toLowerCase() !== 'any size' ? [`- Scale / Size: ${companySize}`] : []),
        ...(cleanTitles ? [`- Preferred Decision-Maker Roles: ${cleanTitles}`] : []),
        ...(excludeCriteria ? [`- EXCLUDE / DO NOT INCLUDE: ${excludeCriteria}`] : []),
        ...(excludeCompanyNames.length > 0
          ? [
              `- DO NOT REPEAT ALREADY-FOUND TARGETS: ${excludeCompanyNames.slice(-120).join(', ')}`,
            ]
          : []),
        '',
        'STRICT ACCURACY RULES:',
        `1. Return ${targetQty} DIFFERENT real operating businesses, merchants, brands, or creators. NEVER return directories, review sites (Clutch, G2, Trustpilot), blog posts, news listicles, or agencies unless agencies were explicitly requested.`,
        '2. CLEAN NAME: In "companyName", return ONLY the brand/company/creator name itself. Do NOT append the country or city beside the name.',
        '3. REAL OFFICIAL WEBSITE & CHANNELS: Always provide the real official root website URL ("https://...") in "website" (if creator-only without a site, leave "website" as "" and populate their verified profile URL). Populate "linkedInUrl", "instagramUrl", and "tiktokUrl" whenever known, and "businessEmail" / "contactName" ONLY if publicly verified (leave "" if unverified, NEVER guess or invent an email).',
        '4. EXACT COUNTRY & BEST ROLE TO PITCH: Put the verified operating city/country in "location" (must strictly match Target Countries unless Global). Put the single BEST decision-maker role/title to pitch this offer to at that company in "suggestedTitle".',
        '5. ULTRA-CONCISE COPY ONLY (NO FLUFF): In "description", write 5-10 words stating ONLY what they sell or do (e.g. "Organic facial serums & cleansers"). In "fitReason", write 4-9 words citing ONLY the concrete match signal (e.g. "Active Shopify store · wholesale program"). NEVER repeat the company name, country, or filler phrases like "This company is a..." or "Great fit because...".',
      ];

      const prospectSchemaProperties = {
        companyName: { type: Type.STRING },
        website: { type: Type.STRING },
        industry: { type: Type.STRING },
        location: { type: Type.STRING },
        description: { type: Type.STRING },
        fitReason: { type: Type.STRING },
        suggestedTitle: { type: Type.STRING },
        contactName: { type: Type.STRING },
        businessEmail: { type: Type.STRING },
        linkedInUrl: { type: Type.STRING },
        instagramUrl: { type: Type.STRING },
        tiktokUrl: { type: Type.STRING },
        fitScore: { type: Type.INTEGER },
      };

      const discoverySchema = {
        type: Type.OBJECT,
        properties: {
          prospects: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: prospectSchemaProperties,
              required: [
                'companyName',
                'website',
                'industry',
                'location',
                'description',
                'fitReason',
                'suggestedTitle',
                'fitScore',
              ],
            },
          },
          searchQueries: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                query: { type: Type.STRING },
              },
              required: ['label', 'query'],
            },
          },
        },
        required: ['prospects', 'searchQueries'],
      };

      const runGroundedPass = async (passPrompt: string, maxBudgetMs: number) => {
        const systemInstruction =
          'You are a Principal B2B & Merchant Lead Research Analyst with live Google Search access. Search the web to find real, verified, currently active targets matching the exact niche and target countries. Respond strictly with a JSON object enclosed in ```json ... ``` containing "prospects" and "searchQueries". Never invent fictional companies, fake URLs, or guessed emails.';

        const fullInstruction = [
          passPrompt,
          '',
          'Return strictly a JSON object inside ```json ... ``` with keys "prospects" (array of { companyName, website, industry, location, description, fitReason, suggestedTitle, contactName, businessEmail, linkedInUrl, instagramUrl, tiktokUrl, fitScore }) and "searchQueries" (array of { label, query }).',
        ].join('\n');

        const response = await generateContentWithRetry(
          ai,
          {
            model: GEMINI_MODEL,
            contents: fullInstruction,
            config: {
              systemInstruction,
              tools: [{ googleSearch: {} }],
            },
          },
          { perAttemptTimeoutMs: 18000, totalBudgetMs: maxBudgetMs, skipRetryOn429: true }
        );

        const groundedSources = extractGroundingSources(response);
        const rawText = (response.text ?? '').trim();
        let prospects: Array<Record<string, unknown>> = [];
        let searchQueries: Array<Record<string, unknown>> = [];

        if (rawText) {
          try {
            const parsed = extractJsonFromText(rawText) as {
              prospects?: Array<Record<string, unknown>>;
              searchQueries?: Array<Record<string, unknown>>;
            };
            if (Array.isArray(parsed.prospects)) prospects = parsed.prospects;
            if (Array.isArray(parsed.searchQueries)) searchQueries = parsed.searchQueries;
          } catch {
            // Fall through with rawText available for structured retry if needed
          }
        }

        return {
          prospects,
          searchQueries,
          groundedSources,
          rawText,
        };
      };

      const runStructuredFallbackPass = async (
        targetQty: number,
        contextNotes: string,
        alreadyFoundNames: string[],
        maxBudgetMs: number
      ) => {
        const structuredPrompt = [
          ...buildSearchRulesBlock(targetQty),
          ...(alreadyFoundNames.length > 0
            ? [`6. DO NOT REPEAT any of these already-listed targets: ${alreadyFoundNames.join(', ')}.`]
            : []),
          'Note: Our backend will immediately fetch and verify every website domain live against its HTML content and reject dead, parked, or off-niche URLs — so ONLY output real active businesses with their genuine official domain.',
          ...(contextNotes
            ? ['', `Additional context from prior search:\n${contextNotes.slice(0, 3500)}`]
            : []),
        ].join('\n');

        const response = await generateContentWithRetry(
          ai,
          {
            model: GEMINI_MODEL,
            contents: structuredPrompt,
            config: {
              systemInstruction:
                'You are a Principal B2B & Merchant Lead Research Analyst. Output real, established, currently active companies, Shopify/DTC merchants, SaaS vendors, or creators strictly matching the criteria and geography, with their exact official website domains. Never invent fictional entities or guessed emails.',
              responseMimeType: 'application/json',
              responseSchema: discoverySchema,
            },
          },
          { perAttemptTimeoutMs: 18000, totalBudgetMs: maxBudgetMs }
        );

        const rawText = (response.text ?? '').trim();
        const parsed = rawText
          ? (extractJsonFromText(rawText) as {
              prospects?: Array<Record<string, unknown>>;
              searchQueries?: Array<Record<string, unknown>>;
            })
          : {};
        return {
          prospects: Array.isArray(parsed.prospects) ? parsed.prospects : [],
          searchQueries: Array.isArray(parsed.searchQueries) ? parsed.searchQueries : [],
          groundedSources: [] as Array<{ title: string; uri: string }>,
        };
      };

      const basePrompt = buildSearchRulesBlock(candidateCount).join('\n');
      let passResult: {
        prospects: Array<Record<string, unknown>>;
        searchQueries: Array<Record<string, unknown>>;
        groundedSources: Array<{ title: string; uri: string }>;
      } = { prospects: [], searchQueries: [], groundedSources: [] };

      let groundedRawText = '';
      let primaryError: unknown = null;
      let searchGroundingUsed = false;
      let searchGroundingDegraded = false;
      let usedUngroundedFallback = false;
      let discoverModelFallback = false;

      if (Date.now() >= searchGroundingBlockedUntilMs) {
        try {
          const grounded = await runGroundedPass(basePrompt, 20000);
          groundedRawText = grounded.rawText;
          searchGroundingUsed = true;
          passResult = {
            prospects: grounded.prospects,
            searchQueries: grounded.searchQueries,
            groundedSources: grounded.groundedSources,
          };
        } catch (err) {
          primaryError = err;
          searchGroundingDegraded = true;
          if (isQuota429Error(err)) {
            searchGroundingBlockedUntilMs = Date.now() + 90 * 1000;
          }
        }
      } else {
        searchGroundingDegraded = true;
      }

      const elapsedAfterPass1 = Date.now() - routeStartedAt;
      if (passResult.prospects.length < candidateCount && elapsedAfterPass1 < 28000) {
        const existingNames = passResult.prospects
          .map((p) => asBoundedStr(p.companyName, 120))
          .filter(Boolean);
        const neededCount = Math.max(count, candidateCount - existingNames.length);
        try {
          const fallbackStructured = await runStructuredFallbackPass(
            neededCount,
            groundedRawText,
            existingNames,
            Math.max(15000, 38000 - elapsedAfterPass1)
          );
          if (fallbackStructured.prospects.length > 0) {
            usedUngroundedFallback = true;
            passResult = {
              prospects: [...passResult.prospects, ...fallbackStructured.prospects],
              searchQueries:
                passResult.searchQueries.length > 0
                  ? passResult.searchQueries
                  : fallbackStructured.searchQueries,
              groundedSources: passResult.groundedSources,
            };
          }
        } catch (fallbackErr) {
          if (!primaryError) primaryError = fallbackErr;
          if (passResult.prospects.length === 0) {
            throw fallbackErr;
          }
        }
      }

      const groundedUrlSet = new Set(
        passResult.groundedSources.map((s) => s.uri.toLowerCase().replace(/\/+$/, ''))
      );

      if (passResult.prospects.length === 0 && primaryError) {
        throw primaryError;
      }

      const rawProspects = passResult.prospects
        .filter((item) => asBoundedStr(item.companyName, 160).length > 0)
        .slice(0, candidateCount)
        .map((item) => {
          const rawFit = Number(item.fitScore);
          const fitScore = Number.isFinite(rawFit)
            ? Math.max(0, Math.min(100, Math.round(rawFit)))
            : 80;
          const cleanLoc = asBoundedStr(item.location, 160) || locations;
          const cleanName = cleanTargetCompanyName(asBoundedStr(item.companyName, 160), cleanLoc);
          const cleanShortTargetCopy = (rawVal: unknown, maxLen: number): string => {
            let txt = asBoundedStr(rawVal, 300).replace(/\s+/g, ' ').trim();
            if (!txt) return '';
            const escapedName = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (escapedName.length >= 2) {
              txt = txt.replace(new RegExp(`^${escapedName}\\s+(is\\s+(an?|the)\\s+|offers\\s+|provides\\s+|sells\\s+)`, 'i'), '');
            }
            txt = txt
              .replace(/^(this\s+(company|brand|business|store|agency|platform)\s+(is\s+(an?|the)\s+|offers\s+|sells\s+)|they\s+(are\s+(an?|the)\s+|sell\s+|offer\s+))/i, '')
              .replace(/^(great|strong|ideal|good|excellent)\s+(fit|match)\s+(because|since|as)\s+/i, '')
              .replace(/\s+/g, ' ')
              .trim();
            if (txt.length > 0) {
              txt = txt.charAt(0).toUpperCase() + txt.slice(1);
            }
            if (txt.length <= maxLen) return txt;
            const cut = txt.slice(0, maxLen - 1);
            const lastSpace = cut.lastIndexOf(' ');
            return `${(lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trim()}…`;
          };
          const rawWeb = sanitizeDiscoveryUrl(item.website);
          const rawLi =
            normalizePersonalLinkedIn(asBoundedStr(item.linkedInUrl, 300)) ||
            normalizeCompanyLinkedIn(asBoundedStr(item.linkedInUrl, 300)) ||
            normalizePersonalLinkedIn(rawWeb) ||
            normalizeCompanyLinkedIn(rawWeb);
          const rawIg =
            normalizeInstagramUrl(asBoundedStr(item.instagramUrl, 300)) ||
            normalizeInstagramUrl(rawWeb);
          const rawTt =
            normalizeTikTokUrl(asBoundedStr(item.tiktokUrl, 300)) ||
            normalizeTikTokUrl(rawWeb);
          const rawEm = asBoundedStr(item.businessEmail, 254).toLowerCase();
          const safeEmail =
            rawEm && !isNoiseEmail(rawEm) && classifyEmail(rawEm, '') !== 'excluded_generic'
              ? rawEm
              : '';

          return {
            companyName: cleanName || asBoundedStr(item.companyName, 160),
            website: isDedicatedChannelHostUrl(rawWeb) ? '' : rawWeb,
            industry: asBoundedStr(item.industry, 120) || industry || 'General',
            location: cleanLoc,
            description: cleanShortTargetCopy(item.description, 110),
            fitReason: cleanShortTargetCopy(item.fitReason, 100),
            suggestedTitle:
              asBoundedStr(item.suggestedTitle, 140) || primaryPreferredTitle || 'Decision Maker',
            contactName: asBoundedStr(item.contactName, 140),
            businessEmail: safeEmail,
            linkedInUrl: rawLi,
            instagramUrl: rawIg,
            tiktokUrl: rawTt,
            fitScore,
          };
        });

      // Deduplicate by normalized company name or root domain (and exclude prior-batch results)
      const seenNames = new Set<string>(
        excludeCompanyNames.map((n) => n.toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean)
      );
      const seenDomains = new Set<string>(
        excludeDomains.map((d) => getRootDomain(d)).filter(Boolean)
      );
      const uniqueProspects = rawProspects.filter((p) => {
        const key = p.companyName.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!key || seenNames.has(key)) return false;
        let domainKey = '';
        if (p.website) {
          try {
            domainKey = getRootDomain(new URL(p.website).hostname);
          } catch {
            domainKey = '';
          }
        }
        if (domainKey && seenDomains.has(domainKey)) return false;
        seenNames.add(key);
        if (domainKey) seenDomains.add(domainKey);
        return true;
      });

      const inspectLivePageEvidence = (html: string, finalUrl: string, companyName: string) => {
        const titleRaw = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
        const title = titleRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);

        const metaMatch =
          html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i) ??
          html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i) ??
          html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([\s\S]*?)["']/i);
        const metaDescription = (metaMatch?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 350);

        const plainBody = html
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;|&#160;/gi, ' ')
          .replace(/&amp;/gi, '&')
          .replace(/\s+/g, ' ')
          .trim();

        const lowerCombined = `${title} ${metaDescription} ${plainBody.slice(0, 4000)}`.toLowerCase();
        const lowerTitle = title.toLowerCase();
        let finalPath = '/';
        let finalHost = '';
        try {
          const fu = new URL(finalUrl);
          finalPath = fu.pathname.toLowerCase();
          finalHost = fu.hostname.toLowerCase();
        } catch {
          // ignore
        }

        const isParkedOrForSale =
          /\b(this domain is (for sale|parked)|domain is for sale|buy this domain|domain may be for sale|inquire about this domain|sedoparking|hugedomains|afternic|godaddy\.com\/domainsearch|namecheap parking)\b/i.test(
            lowerCombined
          ) || /(^|\.)(dan\.com|afternic\.com|hugedomains\.com|sedo\.com|bodis\.com)$/i.test(finalHost);

        const isDeadStorefront =
          /\b(sorry,\s*this store is currently unavailable|only one step left!\s*to finish setting up your new web address|this shop is currently unavailable)\b/i.test(
            lowerCombined
          ) ||
          (finalPath === '/password' && /\b(opening soon|enter using password)\b/i.test(lowerCombined));

        const isErrorOrChallengePage =
          /^(404|403|500|502|503|page not found|not found|site not found|domain not found|access denied|attention required|just a moment|account suspended|error\b)/i.test(
            lowerTitle
          ) ||
          (plainBody.length < 70 && !metaDescription && (!title || title.length < 4));

        // Ensure resolved page actually resembles the brand using meaningful non-generic tokens
        const GENERIC_BRAND_WORDS = new Set([
          'inc', 'llc', 'ltd', 'corp', 'co', 'company', 'group', 'brand', 'brands',
          'studio', 'studios', 'labs', 'lab', 'official', 'solutions', 'solution',
          'services', 'service', 'digital', 'global', 'agency', 'media', 'creative',
          'design', 'tech', 'technology', 'technologies', 'systems', 'consulting',
          'consultants', 'partners', 'partner', 'capital', 'ventures', 'holdings',
          'international', 'store', 'shop', 'online', 'market', 'marketplace', 'club',
          'collective', 'team', 'app', 'software', 'cloud', 'network', 'world', 'pro',
          'plus', 'the', 'and', 'for', 'with',
        ]);
        const brandTokens = companyName
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((t) => t.length >= 3 && !GENERIC_BRAND_WORDS.has(t));
        const hostNorm = finalHost.replace(/^www\./, '').replace(/[^a-z0-9]/g, '');
        const brandSlug = brandTokens.join('');
        const textCheckCorpus = `${hostNorm} ${title} ${metaDescription}`.toLowerCase();
        const brandCoherent =
          brandTokens.length === 0 ||
          (brandSlug.length >= 4 && hostNorm.includes(brandSlug.slice(0, Math.min(6, brandSlug.length)))) ||
          brandTokens.some((tok) => {
            if (hostNorm.includes(tok)) return true;
            const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(`\\b${esc}\\b`, 'i').test(textCheckCorpus);
          });

        const isAlive = !isParkedOrForSale && !isDeadStorefront && !isErrorOrChallengePage && brandCoherent;

        return {
          isAlive,
          title,
          metaDescription,
          bodySnippet: plainBody.slice(0, 1200),
          rejectionReason: isParkedOrForSale
            ? 'Parked or for-sale domain'
            : isDeadStorefront
              ? 'Inactive or password-locked storefront'
              : isErrorOrChallengePage
                ? 'Error, 404, or blocked page'
                : !brandCoherent
                  ? 'Domain content does not match brand name'
                  : '',
        };
      };

      const detectStorefrontAndSignals = (
        htmlChunks: string[],
        discoveredLinks: string[],
        hasEmail: boolean,
        hasIg: boolean,
        hasTt: boolean,
        verifiedWebsite: string
      ): { platform: string; shopifyStoreUrl: string; signals: string[] } => {
        const combinedHtml = htmlChunks.join('\n');
        const combinedLinks = discoveredLinks.join(' ');
        let platform = '';

        const myShopifyMatch = `${combinedHtml}\n${combinedLinks}`.match(
          /https?:\/\/([a-z0-9-]+\.myshopify\.com)(?:\/[^\s"'<>)]*)?/i
        );
        const explicitMyShopifyUrl = myShopifyMatch ? `https://${myShopifyMatch[1].toLowerCase()}` : '';

        if (/cdn\.shopify\.com|Shopify\.theme|myshopify\.com|shopify-section/i.test(combinedHtml) || explicitMyShopifyUrl) {
          platform = 'Shopify';
        } else if (/wp-content\/plugins\/woocommerce|woocommerce-page|woocommerce-Price/i.test(combinedHtml)) {
          platform = 'WooCommerce';
        } else if (/cdn\d*\.bigcommerce\.com|bigcommerce\.com\/s-/i.test(combinedHtml)) {
          platform = 'BigCommerce';
        } else if (/\/mage\/|Magento_|Mage\.Cookies/i.test(combinedHtml)) {
          platform = 'Magento';
        } else if (/data-wf-site|assets\.website-files\.com/i.test(combinedHtml)) {
          platform = 'Webflow';
        } else if (/static\d*\.squarespace\.com|squarespace-cdn\.com/i.test(combinedHtml)) {
          platform = 'Squarespace';
        }

        const shopifyStoreUrl =
          platform === 'Shopify' ? explicitMyShopifyUrl || verifiedWebsite : '';

        const signals: string[] = [];
        if (platform) signals.push(platform);
        const corpus = `${combinedHtml.slice(0, 120000)} ${combinedLinks}`;
        if (/\/(wholesale|stockists|b2b-wholesale|trade)\b|wholesale\s+inquiries|become\s+a\s+stockist|retail\s+partners/i.test(corpus)) {
          signals.push('Wholesale');
        }
        if (/\/(partners|partner-program|affiliates|affiliate-program|ambassadors|creators)\b|affiliate\s+program|partner\s+program|creator\s+program/i.test(corpus)) {
          signals.push('Partner Program');
        }
        if (/\/(careers|jobs)\b|we['’]?re\s+hiring|open\s+positions/i.test(corpus)) {
          signals.push('Hiring');
        }
        if (hasEmail) {
          signals.push('Direct Email');
        }
        if (hasIg || hasTt) {
          signals.push('Social Active');
        }

        return {
          platform,
          shopifyStoreUrl,
          signals: Array.from(new Set(signals)).slice(0, 5),
        };
      };

      // Strict live domain verification & homepage/contact enrichment in parallel
      const verifyAndEnrichProspect = async (p: (typeof uniqueProspects)[number]) => {
        let candidateUrl = p.website ? await parsePublicUrl(p.website) : null;
        let extraCandidateSubpage = '';
        if (candidateUrl) {
          if (candidateUrl.pathname && candidateUrl.pathname !== '/') {
            extraCandidateSubpage = candidateUrl.toString();
          }
          candidateUrl = new URL(candidateUrl.origin);
        }

        // Match exact grounded source only when slug matches company name
        if (!candidateUrl && passResult.groundedSources.length > 0) {
          const slug = p.companyName.toLowerCase().replace(/[^a-z0-9]/g, '');
          const matchedSource = passResult.groundedSources.find((src) => {
            if (isDedicatedChannelHostUrl(src.uri) || isAggregatorOrDirectoryUrl(src.uri)) return false;
            const uLower = src.uri.toLowerCase();
            const tLower = src.title.toLowerCase().replace(/[^a-z0-9]/g, '');
            return slug.length >= 3 && (uLower.includes(slug) || tLower.includes(slug));
          });
          if (matchedSource) {
            const parsedSrc = await parsePublicUrl(matchedSource.uri);
            if (parsedSrc) {
              candidateUrl = new URL(parsedSrc.origin);
            }
          }
        }

        // Resolve official domain via Clearbit autocomplete when missing
        if (!candidateUrl) {
          const cbUrl = await resolveDomainViaClearbit(p.companyName);
          if (cbUrl && !isAggregatorOrDirectoryUrl(cbUrl.toString())) {
            candidateUrl = new URL(cbUrl.origin);
          }
        }

        // Probe https://www.<slug>.com when missing
        let prefetchedHome: { finalUrl: string; html: string } | null = null;
        if (!candidateUrl && !isCreatorOnlyQuery) {
          const brandSlug = p.companyName.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (brandSlug.length >= 4) {
            const probe = await fetchSafeHtml(`https://www.${brandSlug}.com`, 2200);
            if (probe && !isAggregatorOrDirectoryUrl(probe.finalUrl)) {
              const ev = inspectLivePageEvidence(probe.html, probe.finalUrl, p.companyName);
              if (ev.isAlive) {
                prefetchedHome = probe;
                candidateUrl = new URL(new URL(probe.finalUrl).origin);
              }
            }
          }
        }

        let website = '';
        let websiteVerified = false;
        // STRICT PROVENANCE: never carry over unverified LLM-supplied email/LinkedIn/socials blindly
        let businessEmail = '';
        let emailSource: 'live_site' | 'none' = 'none';
        let emailReliability: 'personal' | 'business_desk' | 'not_listed' = 'not_listed';
        let linkedInUrl = '';
        let linkedInSource: 'live_site' | 'search_grounding' | 'none' = 'none';
        let instagramUrl = '';
        let tiktokUrl = '';
        let socialVerified = false;
        let contactName = '';
        let contactNameVerified = false;
        let contactPageUrl = '';
        const fetchedHtmlChunks: string[] = [];
        const discoveredSiteLinks: string[] = [];
        let pageTitle = '';
        let metaDescription = '';
        let bodySnippet = '';
        let jsonLdNotes: string[] = [];
        let verifiedRootDomain = '';

        if (candidateUrl && !isDedicatedChannelHostUrl(candidateUrl.toString())) {
          let activeHomePage = prefetchedHome ?? (await fetchSafeHtml(candidateUrl.toString(), 3200));
          let evidence = activeHomePage
            ? inspectLivePageEvidence(activeHomePage.html, activeHomePage.finalUrl, p.companyName)
            : null;

          // If initial domain failed or looked dead/unrelated, try Clearbit domain once
          if (!activeHomePage || !evidence?.isAlive) {
            const cbUrl = await resolveDomainViaClearbit(p.companyName);
            if (
              cbUrl &&
              cbUrl.hostname !== candidateUrl.hostname &&
              !isAggregatorOrDirectoryUrl(cbUrl.toString())
            ) {
              const cbPage = await fetchSafeHtml(cbUrl.origin, 2800);
              if (cbPage) {
                const cbEv = inspectLivePageEvidence(cbPage.html, cbPage.finalUrl, p.companyName);
                if (cbEv.isAlive) {
                  activeHomePage = cbPage;
                  evidence = cbEv;
                }
              }
            }
          }

          if (activeHomePage && evidence?.isAlive && !isAggregatorOrDirectoryUrl(activeHomePage.finalUrl)) {
            const finalOriginUrl = new URL(activeHomePage.finalUrl);
            website = finalOriginUrl.origin;
            websiteVerified = true;
            pageTitle = evidence.title;
            metaDescription = evidence.metaDescription;
            bodySnippet = evidence.bodySnippet;
            fetchedHtmlChunks.push(activeHomePage.html);

            const rootDomain = getRootDomain(finalOriginUrl.hostname);
            verifiedRootDomain = rootDomain;
            const ext = extractFromHtml(activeHomePage.html, finalOriginUrl.origin, rootDomain);
            discoveredSiteLinks.push(...ext.contactLinks, ...ext.teamLinks);
            jsonLdNotes = ext.jsonLdNotes.slice(0, 6);

            const pickBestEmail = (emails: string[]): { email: string; tier: 'personal' | 'business_desk' } | null => {
              const valid = emails.filter((em) => classifyEmail(em, rootDomain) !== 'excluded_generic');
              if (valid.length === 0) return null;
              const personal = valid
                .filter((em) => classifyEmail(em, rootDomain) === 'personal')
                .sort((a, b) => scoreEmailForDomain(b, rootDomain) - scoreEmailForDomain(a, rootDomain));
              if (personal[0]) return { email: personal[0], tier: 'personal' };
              const desk = valid
                .filter((em) => classifyEmail(em, rootDomain) === 'business_desk')
                .sort((a, b) => scoreEmailForDomain(b, rootDomain) - scoreEmailForDomain(a, rootDomain));
              return desk[0] ? { email: desk[0], tier: 'business_desk' } : null;
            };

            const homeBestEmail = pickBestEmail(ext.emails);
            if (homeBestEmail) {
              businessEmail = homeBestEmail.email;
              emailSource = 'live_site';
              emailReliability = homeBestEmail.tier;
            }
            if (ext.personalLinkedIn[0]) {
              linkedInUrl = ext.personalLinkedIn[0];
              linkedInSource = 'live_site';
            } else if (ext.companyLinkedIn[0]) {
              linkedInUrl = ext.companyLinkedIn[0];
              linkedInSource = 'live_site';
            }
            if (ext.instagramUrls[0]) {
              instagramUrl = ext.instagramUrls[0];
              socialVerified = true;
            }
            if (ext.tiktokUrls[0]) {
              tiktokUrl = ext.tiktokUrls[0];
              socialVerified = true;
            }
            if (ext.contactLinks[0]) contactPageUrl = ext.contactLinks[0];

            // Also scan contact/team page or original suggested subpage to collect emails & signals
            const followUpUrl =
              ext.contactLinks[0] ||
              ext.teamLinks[0] ||
              (extraCandidateSubpage && extraCandidateSubpage.startsWith(finalOriginUrl.origin)
                ? extraCandidateSubpage
                : `${finalOriginUrl.origin}/contact`);
            if (followUpUrl && (!businessEmail || !linkedInUrl || !contactPageUrl)) {
              const subPage = await fetchSafeHtml(followUpUrl, 2200);
              if (subPage) {
                fetchedHtmlChunks.push(subPage.html);
                if (/contact|partner|wholesale|reach/i.test(subPage.finalUrl)) {
                  contactPageUrl = subPage.finalUrl;
                }
                const subExt = extractFromHtml(subPage.html, finalOriginUrl.origin, rootDomain);
                discoveredSiteLinks.push(...subExt.contactLinks, ...subExt.teamLinks);
                jsonLdNotes = [...jsonLdNotes, ...subExt.jsonLdNotes].slice(0, 8);
                if (subExt.plainText) {
                  bodySnippet = `${bodySnippet} ${subExt.plainText.slice(0, 600)}`.slice(0, 1800);
                }
                if (!businessEmail) {
                  const subBest = pickBestEmail(subExt.emails);
                  if (subBest) {
                    businessEmail = subBest.email;
                    emailSource = 'live_site';
                    emailReliability = subBest.tier;
                  }
                }
                if (!linkedInUrl || !normalizePersonalLinkedIn(linkedInUrl)) {
                  if (subExt.personalLinkedIn[0]) {
                    linkedInUrl = subExt.personalLinkedIn[0];
                    linkedInSource = 'live_site';
                  } else if (!linkedInUrl && subExt.companyLinkedIn[0]) {
                    linkedInUrl = subExt.companyLinkedIn[0];
                    linkedInSource = 'live_site';
                  }
                }
                if (!instagramUrl && subExt.instagramUrls[0]) {
                  instagramUrl = subExt.instagramUrls[0];
                  socialVerified = true;
                }
                if (!tiktokUrl && subExt.tiktokUrls[0]) {
                  tiktokUrl = subExt.tiktokUrls[0];
                  socialVerified = true;
                }
              }
            }

            // Only keep LLM-suggested contactName if FULL name appears in live evidence
            const evidenceBlob = `${pageTitle} ${metaDescription} ${bodySnippet} ${jsonLdNotes.join(' ')}`;
            if (p.contactName && verifyFullNameInText(p.contactName, evidenceBlob)) {
              contactName = p.contactName;
              contactNameVerified = true;
            }
          }
        }

        // For creator-only searches without a live website, allow social links ONLY if observed in live Google Search grounding URLs
        if (isCreatorOnlyQuery && !websiteVerified) {
          const matchesGrounding = (u: string) =>
            Boolean(u) && groundedUrlSet.has(u.toLowerCase().replace(/\/+$/, ''));
          if (!instagramUrl && matchesGrounding(p.instagramUrl)) {
            instagramUrl = p.instagramUrl;
          }
          if (!tiktokUrl && matchesGrounding(p.tiktokUrl)) {
            tiktokUrl = p.tiktokUrl;
          }
          if (!linkedInUrl && matchesGrounding(p.linkedInUrl)) {
            linkedInUrl = p.linkedInUrl;
            linkedInSource = 'search_grounding';
          }
        }

        // Strict verification gate:
        // Company/Merchant targets MUST have a live, non-parked, verified website (websiteVerified === true).
        // Creator-only targets may pass with a verified website OR grounded social channel.
        const hasVerifiedSocial = Boolean(instagramUrl || tiktokUrl || linkedInUrl);
        if (!isCreatorOnlyQuery && !websiteVerified) {
          return null;
        }
        if (isCreatorOnlyQuery && !websiteVerified && !hasVerifiedSocial) {
          return null;
        }

        const emailMxStatus = businessEmail ? await verifyEmailMx(businessEmail) : 'not_checked';
        if (businessEmail && emailMxStatus === 'no_mx') {
          // Drop emails whose domain has no valid MX/A record so bounces aren't handed to users
          businessEmail = '';
          emailSource = 'none';
          emailReliability = 'not_listed';
        }

        const detected = detectStorefrontAndSignals(
          fetchedHtmlChunks,
          discoveredSiteLinks,
          Boolean(businessEmail),
          Boolean(instagramUrl),
          Boolean(tiktokUrl),
          website
        );

        return {
          companyName: p.companyName,
          website,
          websiteVerified,
          industry: p.industry,
          location: p.location,
          description: p.description,
          fitReason: p.fitReason,
          suggestedTitle: p.suggestedTitle,
          contactName,
          contactNameVerified,
          businessEmail,
          emailSource,
          emailReliability,
          emailMxStatus: businessEmail ? emailMxStatus : 'not_checked',
          linkedInUrl,
          linkedInSource,
          instagramUrl,
          tiktokUrl,
          socialVerified,
          contactPageUrl,
          platform: detected.platform,
          shopifyStoreUrl: detected.shopifyStoreUrl,
          signals: detected.signals,
          fitScore: p.fitScore,
          audited: false,
          _evidence: {
            pageTitle,
            metaDescription,
            bodySnippet: bodySnippet.slice(0, 500),
            jsonLdNotes,
            rootDomain: verifiedRootDomain,
          },
        };
      };

      const verifiedProspectsRaw: Array<Awaited<ReturnType<typeof verifyAndEnrichProspect>>> = [];
      const verifyChunkSize = 8;
      for (let idx = 0; idx < uniqueProspects.length; idx += verifyChunkSize) {
        const chunk = uniqueProspects.slice(idx, idx + verifyChunkSize);
        const chunkResults = await Promise.all(chunk.map(verifyAndEnrichProspect));
        verifiedProspectsRaw.push(...chunkResults);
      }
      const liveVerifiedCandidates = verifiedProspectsRaw.filter(
        (p): p is NonNullable<typeof p> => p !== null
      );

      if (liveVerifiedCandidates.length === 0) {
        res.status(502).json({
          error:
            'No live-verified matching targets passed website & accuracy checks. Try broadening your target description or countries and search again.',
        });
        return;
      }

      // Post-fetch Evidence Verification Pass: verify live HTML title/meta/body strictly matches niche, country, and exclusions
      let finalProspects = liveVerifiedCandidates.map(({ _evidence: _, ...rest }) => rest);
      let auditStatus: 'completed' | 'skipped_timeout' | 'failed' = 'skipped_timeout';
      const elapsedBeforeVerify = Date.now() - routeStartedAt;

      if (elapsedBeforeVerify < 52000 && liveVerifiedCandidates.length > 0) {
        try {
          const candidateDigest = liveVerifiedCandidates.map((c, idx) => ({
            index: idx,
            companyName: c.companyName,
            website: c.website || 'social-only',
            claimedLocation: c.location,
            claimedIndustry: c.industry,
            platform: c.platform || 'Unknown',
            signals: c.signals,
            livePageTitle: c._evidence.pageTitle || 'N/A',
            liveMetaDescription: c._evidence.metaDescription || 'N/A',
            liveBodySnippet: c._evidence.bodySnippet || 'N/A',
            jsonLdPeople: c._evidence.jsonLdNotes,
            initialRole: c.suggestedTitle,
          }));

          const verifyPrompt = [
            'Audit each live-fetched candidate against the user target criteria and score accuracy strictly.',
            `User Request: ${keywords}`,
            ...(distinctIndustry ? [`Focus / Niche: ${distinctIndustry}`] : []),
            `Target Countries: ${locations}${isGlobalTarget ? ' (Global allowed)' : ' (STRICT: reject companies headquartered/operating primarily outside these countries)'}`,
            ...(companySize && companySize.toLowerCase() !== 'any size' ? [`Target Scale: ${companySize}`] : []),
            ...(cleanTitles ? [`Preferred Best Role to Pitch: ${cleanTitles}`] : []),
            ...(excludeCriteria ? [`STRICTLY EXCLUDE: ${excludeCriteria}`] : []),
            '',
            'AUDITING RULES:',
            '1. Inspect livePageTitle, liveMetaDescription, liveBodySnippet, platform, and signals.',
            '2. Set isAccurateMatch = false if the live site is an unrelated industry, a directory/blog/news listicle, an agency/consultancy when product brands/merchants/SaaS were requested (unless agencies were requested), matches STRICTLY EXCLUDE, or is clearly in the wrong country.',
            '3. Write ultra-short copy with zero filler: evidenceSummary (5-10 words max stating ONLY what the live site sells/does) and fitReason (4-9 words max citing ONLY observed signals like platform, product niche, or wholesale/partner program). Never repeat company name or country.',
            '4. Set bestRoleToPitch to the single best decision-maker role to pitch at this specific business.',
            '5. Set observedContactName ONLY if an explicit person name appears in jsonLdPeople or liveBodySnippet (otherwise "").',
            '6. Calibrate fitScore (0-100) honestly from live evidence (88-98 = exact country + exact niche + active buying/platform signals; 72-87 = solid match; <70 = weak match).',
            '',
            'CANDIDATES TO AUDIT:',
            JSON.stringify(candidateDigest, null, 2),
          ].join('\n');

          const { response: verifyResp, usedFallback: auditFallback } =
            await generateContentWithMeta(
              ai,
              {
                model: GEMINI_MODEL,
                contents: verifyPrompt,
                config: {
                  systemInstruction:
                    'You are a strict B2B Lead Verification Auditor. Reject false positives, off-niche firms, agencies posing as brands, directories, and wrong-country targets based strictly on the live homepage evidence provided.',
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      verifications: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            index: { type: Type.INTEGER },
                            isAccurateMatch: { type: Type.BOOLEAN },
                            rejectionReason: { type: Type.STRING },
                            verifiedLocation: { type: Type.STRING },
                            bestRoleToPitch: { type: Type.STRING },
                            evidenceSummary: { type: Type.STRING },
                            fitReason: { type: Type.STRING },
                            observedContactName: { type: Type.STRING },
                            fitScore: { type: Type.INTEGER },
                          },
                          required: [
                            'index',
                            'isAccurateMatch',
                            'verifiedLocation',
                            'bestRoleToPitch',
                            'evidenceSummary',
                            'fitReason',
                            'fitScore',
                          ],
                        },
                      },
                    },
                    required: ['verifications'],
                  },
                },
              },
              { perAttemptTimeoutMs: 16000, totalBudgetMs: Math.max(12000, 62000 - elapsedBeforeVerify) }
            );

          if (auditFallback) discoverModelFallback = true;

          const rawVerify = (verifyResp.text ?? '').trim();
          if (rawVerify) {
            const parsedVerify = extractJsonFromText(rawVerify) as {
              verifications?: Array<Record<string, unknown>>;
            };
            const items = Array.isArray(parsedVerify.verifications) ? parsedVerify.verifications : [];
            if (items.length > 0) {
              auditStatus = 'completed';
              const byIdx = new Map<number, Record<string, unknown>>();
              for (const it of items) {
                const idxNum = Number(it.index);
                if (Number.isInteger(idxNum)) byIdx.set(idxNum, it);
              }

              const audited = liveVerifiedCandidates
                .map((cand, idx) => {
                  const v = byIdx.get(idx);
                  if (!v) return null;
                  if (v.isAccurateMatch !== true) return null;
                  const rawScore = Number(v.fitScore);
                  const calibratedScore = Number.isFinite(rawScore)
                    ? Math.max(40, Math.min(99, Math.round(rawScore)))
                    : cand.fitScore;
                  const observedName = asBoundedStr(v.observedContactName, 140);
                  const evidenceBlob = `${cand._evidence.pageTitle} ${cand._evidence.metaDescription} ${cand._evidence.bodySnippet} ${cand._evidence.jsonLdNotes.join(' ')}`;
                  const verifiedFull = Boolean(
                    observedName && verifyFullNameInText(observedName, evidenceBlob)
                  );
                  const verifiedContactName = verifiedFull
                    ? observedName
                    : cand.contactNameVerified
                      ? cand.contactName
                      : '';

                  const trimAuditedCopy = (rawText: unknown, fallback: string, maxLen: number): string => {
                    let txt = asBoundedStr(rawText, 300).replace(/\s+/g, ' ').trim() || fallback;
                    const escaped = cand.companyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    if (escaped.length >= 2) {
                      txt = txt.replace(new RegExp(`^${escaped}\\s+(is\\s+(an?|the)\\s+|offers\\s+|provides\\s+|sells\\s+)`, 'i'), '');
                    }
                    txt = txt
                      .replace(/^(this\s+(company|brand|business|store|agency|platform)\s+(is\s+(an?|the)\s+|offers\s+|sells\s+)|they\s+(are\s+(an?|the)\s+|sell\s+|offer\s+))/i, '')
                      .replace(/^(great|strong|ideal|good|excellent)\s+(fit|match)\s+(because|since|as)\s+/i, '')
                      .trim();
                    if (txt.length > 0) txt = txt.charAt(0).toUpperCase() + txt.slice(1);
                    if (txt.length <= maxLen) return txt;
                    const cut = txt.slice(0, maxLen - 1);
                    const lastSpace = cut.lastIndexOf(' ');
                    return `${(lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trim()}…`;
                  };

                  const { _evidence: _, ...cleanCand } = cand;
                  return {
                    ...cleanCand,
                    location: asBoundedStr(v.verifiedLocation, 160) || cleanCand.location,
                    suggestedTitle:
                      asBoundedStr(v.bestRoleToPitch, 140) || cleanCand.suggestedTitle,
                    description: trimAuditedCopy(v.evidenceSummary, cleanCand.description, 110),
                    fitReason: trimAuditedCopy(v.fitReason, cleanCand.fitReason, 100),
                    contactName: verifiedContactName,
                    contactNameVerified: Boolean(verifiedContactName),
                    fitScore: calibratedScore,
                    audited: true,
                  };
                })
                .filter((x): x is NonNullable<typeof x> => x !== null);

              if (audited.length > 0) {
                finalProspects = audited;
              } else if (items.length >= liveVerifiedCandidates.length) {
                res.status(502).json({
                  error: `Checked ${liveVerifiedCandidates.length} live websites, but none strictly matched your niche, country, or exclusion criteria. Broaden your request or adjust exclusions and try again.`,
                });
                return;
              }
            } else {
              auditStatus = 'failed';
            }
          } else {
            auditStatus = 'failed';
          }
        } catch {
          auditStatus = 'failed';
        }
      }

      const prospects = finalProspects
        .sort((a, b) => b.fitScore - a.fitScore)
        .slice(0, count);

      const sources: Array<{ title: string; uri: string }> = [];
      const seenUris = new Set<string>();

      for (const gs of passResult.groundedSources.slice(0, 8)) {
        if (seenUris.has(gs.uri)) continue;
        seenUris.add(gs.uri);
        sources.push(gs);
      }

      for (const qItem of passResult.searchQueries.slice(0, 4)) {
        const label = asBoundedStr(qItem.label, 120);
        const queryText = asBoundedStr(qItem.query, 240);
        if (!queryText) continue;
        const uri = `https://www.google.com/search?q=${encodeURIComponent(queryText)}`;
        if (seenUris.has(uri)) continue;
        seenUris.add(uri);
        sources.push({
          title: label ? `Google Search: ${label}` : `Search: ${queryText}`,
          uri,
        });
      }

      const auditedCount = prospects.filter((p) => p.audited).length;

      res.json({
        prospects,
        sources,
        verificationSummary: {
          candidatesChecked: uniqueProspects.length,
          liveVerifiedCount: liveVerifiedCandidates.length,
          accurateMatchCount: auditStatus === 'completed' ? auditedCount : 0,
          auditedCount,
          auditStatus,
          searchGroundingUsed,
          searchGroundingDegraded,
          usedUngroundedFallback,
          modelFallback: discoverModelFallback,
        },
      });
    } catch (err) {
      console.error('[discover-prospects error]', err instanceof Error ? err.message : String(err));
      const { status, message } = parseGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/prospects/lookup-contact', verifyFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const companyName = asBoundedStr(body.companyName, 160);
      const rawWebsite = asBoundedStr(body.website, 300);
      const industry = asBoundedStr(body.industry, 120);
      const location = asBoundedStr(body.location, 160);
      const suggestedTitle = asBoundedStr(body.suggestedTitle, 140) || 'Decision Maker';

      if (!companyName) {
        res.status(400).json({ error: 'Company name is required for contact lookup.' });
        return;
      }

      let startUrl = await parsePublicUrl(rawWebsite);
      if (!startUrl && companyName.length >= 2) {
        startUrl = await resolveDomainViaClearbit(companyName);
      }
      const companyRootDomain = startUrl ? getRootDomain(startUrl.hostname) : '';

      type EmailOrigin = 'website' | 'github' | 'wikidata' | 'wikipedia' | 'hackernews' | 'npm';
      const allEmails = new Set<string>();
      const emailOrigins = new Map<string, EmailOrigin>();
      const authorVerifiedEmails = new Set<string>();
      const sourcesChecked = new Set<string>();
      const knownPersonNames: string[] = [];

      const recordEmail = (em: string, origin: EmailOrigin, isAuthorProfile = false) => {
        const clean = em.trim().toLowerCase();
        if (!clean || isNoiseEmail(clean, companyRootDomain)) return;
        allEmails.add(clean);
        // Prefer website/github author over secondary sources
        if (!emailOrigins.has(clean) || origin === 'website') {
          emailOrigins.set(clean, origin);
        }
        if (isAuthorProfile) {
          authorVerifiedEmails.add(clean);
        }
      };

      const allPersonalLinkedIn = new Set<string>();
      const allCompanyLinkedIn = new Set<string>();
      const allInstagramUrls = new Set<string>();
      const allTikTokUrls = new Set<string>();
      if (rawWebsite) {
        const directIg = normalizeInstagramUrl(rawWebsite);
        if (directIg) allInstagramUrls.add(directIg);
        const directTt = normalizeTikTokUrl(rawWebsite);
        if (directTt) allTikTokUrls.add(directTt);
      }
      let contactPageUrl = '';
      const textSnippets: string[] = [];

      // Task A: Deep Company Website Crawl (homepage + sitemap discovery + up to 10 team/about/contact/role pages)
      const crawlWebsite = async () => {
        if (!startUrl) return;
        const homePage = await fetchSafeHtml(startUrl.toString());
        if (!homePage) return;
        sourcesChecked.add('website');

        const baseOrigin = new URL(homePage.finalUrl).origin;
        const homeExt = extractFromHtml(homePage.html, baseOrigin, companyRootDomain);
        homeExt.emails.forEach((e) => recordEmail(e, 'website'));
        homeExt.jsonLdNotes.forEach((n) => {
          const m = n.match(/^Person:\s*([^(]+)/i);
          if (m?.[1]) knownPersonNames.push(m[1].trim());
        });
        homeExt.personalLinkedIn.forEach((u) => allPersonalLinkedIn.add(u));
        homeExt.companyLinkedIn.forEach((u) => allCompanyLinkedIn.add(u));
        homeExt.instagramUrls.forEach((u) => allInstagramUrls.add(u));
        homeExt.tiktokUrls.forEach((u) => allTikTokUrls.add(u));
        if (homeExt.jsonLdNotes.length > 0) {
          textSnippets.push(`[Homepage People JSON-LD]: ${homeExt.jsonLdNotes.join('; ')}`);
        }
        if (homeExt.linkedInContextNotes.length > 0) {
          textSnippets.push(
            `[Homepage Personal LinkedIn Context]: ${homeExt.linkedInContextNotes.slice(0, 6).join(' | ')}`
          );
        }
        if (homeExt.plainText) {
          textSnippets.push(`[Homepage ${homePage.finalUrl}]: ${homeExt.plainText.slice(0, 2200)}`);
        }

        const candidatePages: string[] = [];
        const seenPages = new Set<string>([homePage.finalUrl]);
        const queuePage = (url: string) => {
          const clean = url.split('#')[0];
          if (!seenPages.has(clean) && candidatePages.length < 10) {
            seenPages.add(clean);
            candidatePages.push(clean);
          }
        };

        homeExt.teamLinks.forEach(queuePage);
        homeExt.contactLinks.forEach(queuePage);
        homeExt.bioHubLinks.slice(0, 2).forEach(queuePage);

        const homeHostClean = new URL(homePage.finalUrl).hostname.toLowerCase().replace(/^www\./, '');
        const isSocialOrBioHost =
          /(^|\.)(tiktok\.com|instagram\.com|youtube\.com|youtu\.be|linkedin\.com|x\.com|twitter\.com|linktr\.ee|beacons\.ai|bento\.me|bio\.link|linkin\.bio)$/i.test(
            homeHostClean
          );

        if (!isSocialOrBioHost) {
          // If homepage didn't expose enough team/contact links, peek at sitemap.xml
          if (candidatePages.length < 5) {
            const sitemapResp = await fetchSafeHtml(`${baseOrigin}/sitemap.xml`, 2500);
            if (sitemapResp) {
              const locMatches = sitemapResp.html.match(/<loc>([^<]+)<\/loc>/gi) ?? [];
              for (const loc of locMatches.slice(0, 160)) {
                const inner = loc.replace(/<\/?loc>/gi, '').trim();
                if (
                  /\/(team|our-team|leadership|people|founders|about|about-us|company|partners|contact|contact-us|sales|enterprise|press|privacy|legal|security|imprint)(\/|$)/i.test(
                    inner
                  )
                ) {
                  queuePage(inner);
                }
              }
            }
          }

          // High-yield fallbacks for leadership profiles & role company emails
          [
            `${baseOrigin}/team`,
            `${baseOrigin}/about`,
            `${baseOrigin}/about-us`,
            `${baseOrigin}/leadership`,
            `${baseOrigin}/contact`,
            `${baseOrigin}/contact-us`,
            `${baseOrigin}/partners`,
            `${baseOrigin}/sales`,
            `${baseOrigin}/privacy`,
            `${baseOrigin}/legal`,
            `${baseOrigin}/.well-known/security.txt`,
          ].forEach(queuePage);
        }

        const subPages = await Promise.all(candidatePages.map((u) => fetchSafeHtml(u, 3600)));
        for (const page of subPages) {
          if (!page) continue;
          const pLower = new URL(page.finalUrl).pathname.toLowerCase();
          if (!contactPageUrl && /contact|connect|get-in-touch|reach/.test(pLower)) {
            contactPageUrl = page.finalUrl;
          }
          const ext = extractFromHtml(page.html, baseOrigin, companyRootDomain);
          ext.emails.forEach((e) => recordEmail(e, 'website'));
          ext.jsonLdNotes.forEach((n) => {
            const m = n.match(/^Person:\s*([^(]+)/i);
            if (m?.[1]) knownPersonNames.push(m[1].trim());
          });
          ext.personalLinkedIn.forEach((u) => allPersonalLinkedIn.add(u));
          ext.companyLinkedIn.forEach((u) => allCompanyLinkedIn.add(u));
          ext.instagramUrls.forEach((u) => allInstagramUrls.add(u));
          ext.tiktokUrls.forEach((u) => allTikTokUrls.add(u));
          if (ext.jsonLdNotes.length > 0) {
            textSnippets.push(`[${page.finalUrl} JSON-LD]: ${ext.jsonLdNotes.join('; ')}`);
          }
          if (ext.linkedInContextNotes.length > 0) {
            textSnippets.push(
              `[${page.finalUrl} Personal LinkedIn]: ${ext.linkedInContextNotes.slice(0, 6).join(' | ')}`
            );
          }
          if (ext.plainText) {
            textSnippets.push(`[Page ${page.finalUrl}]: ${ext.plainText.slice(0, 2200)}`);
          }
        }
      };

      const fetchGitHubUserAndSocials = async (login: string) => {
        const headers = {
          'User-Agent': 'LeadGenAI-Lookup/1.0',
          Accept: 'application/vnd.github+json',
        };
        const [uResp, sResp] = await Promise.all([
          fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, {
            signal: AbortSignal.timeout(2500),
            headers,
          }).catch(() => null),
          fetch(`https://api.github.com/users/${encodeURIComponent(login)}/social_accounts`, {
            signal: AbortSignal.timeout(2500),
            headers,
          }).catch(() => null),
        ]);
        const prof = uResp && uResp.ok ? ((await uResp.json()) as Record<string, unknown>) : null;
        const socials =
          sResp && sResp.ok
            ? ((await sResp.json()) as Array<{ provider?: string; url?: string }>)
            : [];
        return { prof, socials };
      };

      // Task B: Free GitHub Org, Social Accounts, Public Members & Top Contributors Lookup
      const enrichFromGitHub = async () => {
        try {
          const cleanName = companyName.replace(/[^a-zA-Z0-9\s-]/g, ' ').trim();
          if (cleanName.length < 2) return;
          const ghHeaders = {
            'User-Agent': 'LeadGenAI-Lookup/1.0',
            Accept: 'application/vnd.github+json',
          };
          const searchResp = await fetch(
            `https://api.github.com/search/users?q=${encodeURIComponent(cleanName)}+type:org&per_page=4`,
            { signal: AbortSignal.timeout(3200), headers: ghHeaders }
          );
          if (!searchResp.ok) return;
          const searchData = (await searchResp.json()) as {
            items?: Array<{ login: string }>;
          };
          const orgCandidates = searchData.items ?? [];
          if (orgCandidates.length === 0) return;

          const slugTarget = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
          let matchedOrg: Record<string, unknown> | null = null;

          const orgDetails = await Promise.all(
            orgCandidates.slice(0, 3).map(async (item) => {
              const r = await fetch(`https://api.github.com/orgs/${encodeURIComponent(item.login)}`, {
                signal: AbortSignal.timeout(2500),
                headers: ghHeaders,
              }).catch(() => null);
              return r && r.ok ? ((await r.json()) as Record<string, unknown>) : null;
            })
          );

          for (const org of orgDetails) {
            if (!org) continue;
            const blog = String(org.blog ?? '').trim().toLowerCase();
            let blogRoot = '';
            if (blog) {
              try {
                const normBlog = blog.startsWith('http') ? blog : `https://${blog}`;
                blogRoot = getRootDomain(new URL(normBlog).hostname);
              } catch {
                blogRoot = '';
              }
            }
            const login = String(org.login ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
            if (companyRootDomain && blogRoot && blogRoot === companyRootDomain) {
              matchedOrg = org;
              break;
            }
            // Only allow slug fallback when no conflicting website domain is set on the org
            if (!matchedOrg && !blogRoot && !companyRootDomain && login === slugTarget) {
              matchedOrg = org;
            }
          }

          if (!matchedOrg) return;
          sourcesChecked.add('github');
          const orgLogin = String(matchedOrg.login ?? '');
          const orgEmail = String(matchedOrg.email ?? '').trim().toLowerCase();
          if (orgEmail) {
            recordEmail(orgEmail, 'github');
          }

          const [orgSocialsResp, membersResp, reposResp] = await Promise.all([
            fetch(`https://api.github.com/orgs/${encodeURIComponent(orgLogin)}/social_accounts`, {
              signal: AbortSignal.timeout(2500),
              headers: ghHeaders,
            }).catch(() => null),
            fetch(
              `https://api.github.com/orgs/${encodeURIComponent(orgLogin)}/public_members?per_page=5`,
              { signal: AbortSignal.timeout(2500), headers: ghHeaders }
            ).catch(() => null),
            fetch(
              `https://api.github.com/orgs/${encodeURIComponent(orgLogin)}/repos?sort=updated&per_page=2`,
              { signal: AbortSignal.timeout(2500), headers: ghHeaders }
            ).catch(() => null),
          ]);

          if (orgSocialsResp && orgSocialsResp.ok) {
            const orgSocials = (await orgSocialsResp.json()) as Array<{ url?: string }>;
            for (const s of orgSocials) {
              const u = String(s.url ?? '');
              const pLi = normalizePersonalLinkedIn(u);
              if (pLi) allPersonalLinkedIn.add(pLi);
              const cLi = normalizeCompanyLinkedIn(u);
              if (cLi) allCompanyLinkedIn.add(cLi);
            }
          }

          const loginsToInspect = new Set<string>();
          if (membersResp && membersResp.ok) {
            const members = (await membersResp.json()) as Array<{ login?: string }>;
            members.forEach((mem) => {
              if (mem.login) loginsToInspect.add(mem.login);
            });
          }

          if (reposResp && reposResp.ok) {
            const repos = (await reposResp.json()) as Array<{ name?: string; fork?: boolean }>;
            const primaryRepo = repos.find((r) => !r.fork && r.name) ?? repos[0];
            if (primaryRepo?.name) {
              const [contribResp, commitsResp] = await Promise.all([
                loginsToInspect.size < 3
                  ? fetch(
                      `https://api.github.com/repos/${encodeURIComponent(orgLogin)}/${encodeURIComponent(primaryRepo.name)}/contributors?per_page=5`,
                      { signal: AbortSignal.timeout(2500), headers: ghHeaders }
                    ).catch(() => null)
                  : Promise.resolve(null),
                fetch(
                  `https://api.github.com/repos/${encodeURIComponent(orgLogin)}/${encodeURIComponent(primaryRepo.name)}/commits?per_page=8`,
                  { signal: AbortSignal.timeout(2500), headers: ghHeaders }
                ).catch(() => null),
              ]);
              if (contribResp && contribResp.ok) {
                const contribs = (await contribResp.json()) as Array<{ login?: string; type?: string }>;
                contribs.forEach((c) => {
                  if (c.login && c.type !== 'Bot') loginsToInspect.add(c.login);
                });
              }
              if (commitsResp && commitsResp.ok) {
                const commits = (await commitsResp.json()) as Array<{
                  commit?: { author?: { name?: string; email?: string } };
                  author?: { login?: string; type?: string };
                }>;
                const commitAuthors: string[] = [];
                for (const cm of commits) {
                  if (cm.author?.type === 'Bot') continue;
                  const aName = (cm.commit?.author?.name ?? '').trim();
                  const aEmail = (cm.commit?.author?.email ?? '').trim().toLowerCase();
                  const emDomain = aEmail.includes('@') ? getRootDomain(aEmail.split('@')[1] ?? '') : '';
                  if (
                    aEmail &&
                    !isNoiseEmail(aEmail, companyRootDomain) &&
                    classifyEmail(aEmail, companyRootDomain) !== 'excluded_generic' &&
                    (!companyRootDomain || emDomain === companyRootDomain)
                  ) {
                    recordEmail(aEmail, 'github', true);
                    if (aName) {
                      knownPersonNames.push(aName);
                      commitAuthors.push(`${aName} <${aEmail}>`);
                    }
                  }
                }
                if (commitAuthors.length > 0) {
                  textSnippets.push(`[GitHub Verified Author Emails]: ${commitAuthors.slice(0, 4).join('; ')}`);
                }
              }
            }
          }

          const inspectedLogins = Array.from(loginsToInspect).slice(0, 6);
          if (inspectedLogins.length > 0) {
            const results = await Promise.all(inspectedLogins.map(fetchGitHubUserAndSocials));
            const memberSummaries: string[] = [];
            for (const { prof, socials } of results) {
              if (!prof) continue;
              const mName = String(prof.name ?? prof.login ?? '').trim();
              const mEmail = String(prof.email ?? '').trim().toLowerCase();
              const mBio = String(prof.bio ?? '').trim();
              const mBlog = String(prof.blog ?? '').trim();
              const mEmailRoot = mEmail.includes('@') ? getRootDomain(mEmail.split('@')[1] ?? '') : '';
              if (
                mEmail &&
                !isNoiseEmail(mEmail, companyRootDomain) &&
                (!companyRootDomain || mEmailRoot === companyRootDomain)
              ) {
                recordEmail(mEmail, 'github', true);
                if (mName) knownPersonNames.push(mName);
              }
              const memberPersonalLi: string[] = [];
              for (const soc of socials) {
                const sUrl = String(soc.url ?? '');
                const pLi = normalizePersonalLinkedIn(sUrl);
                if (pLi) {
                  allPersonalLinkedIn.add(pLi);
                  memberPersonalLi.push(pLi);
                }
              }
              const pLiInBio = normalizePersonalLinkedIn(mBlog);
              if (pLiInBio) {
                allPersonalLinkedIn.add(pLiInBio);
                memberPersonalLi.push(pLiInBio);
              }
              if (
                mName &&
                (mEmail || mBio || memberPersonalLi.length > 0)
              ) {
                memberSummaries.push(
                  `${mName}${mBio ? ` (${mBio})` : ''}${mEmail ? ` <${mEmail}>` : ''}${
                    memberPersonalLi[0] ? ` [LinkedIn: ${memberPersonalLi[0]}]` : ''
                  }`
                );
              }
            }
            if (memberSummaries.length > 0) {
              textSnippets.push(`[GitHub Org ${orgLogin} Team & Maintainers]: ${memberSummaries.join('; ')}`);
            }
          }
        } catch {
          // Non-fatal free enrichment failure
        }
      };

      // Task C: Free Wikidata Leadership Graph (CEO / Founders -> Personal LinkedIn P6634)
      const enrichFromWikidata = async () => {
        try {
          const searchResp = await fetch(
            `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(companyName)}&language=en&format=json&limit=3`,
            { signal: AbortSignal.timeout(3000), headers: { 'User-Agent': 'LeadGenAI-Lookup/1.0' } }
          );
          if (!searchResp.ok) return;
          const sJson = (await searchResp.json()) as {
            search?: Array<{ id?: string; label?: string; description?: string }>;
          };
          const candidates = (sJson.search ?? []).map((x) => x.id).filter((id): id is string => Boolean(id));
          if (candidates.length === 0) return;

          const entResp = await fetch(
            `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${candidates.join('|')}&props=labels|claims&languages=en&format=json`,
            { signal: AbortSignal.timeout(3000), headers: { 'User-Agent': 'LeadGenAI-Lookup/1.0' } }
          );
          if (!entResp.ok) return;
          const entJson = (await entResp.json()) as {
            entities?: Record<
              string,
              {
                labels?: { en?: { value?: string } };
                claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>;
              }
            >;
          };

          const entities = entJson.entities ?? {};
          const getClaimStrings = (
            claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> | undefined,
            prop: string
          ): string[] => {
            return (claims?.[prop] ?? [])
              .map((c) => c.mainsnak?.datavalue?.value)
              .filter((v): v is string => typeof v === 'string');
          };
          const getClaimEntityIds = (
            claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> | undefined,
            prop: string
          ): string[] => {
            return (claims?.[prop] ?? [])
              .map((c) => {
                const v = c.mainsnak?.datavalue?.value as { id?: string } | undefined;
                return v?.id ?? '';
              })
              .filter(Boolean);
          };

          let matchedCoId = '';
          const normCompany = companyName.toLowerCase().replace(/[^a-z0-9]/g, '');
          for (const id of candidates) {
            const ent = entities[id];
            if (!ent) continue;
            const websiteRoots = getClaimStrings(ent.claims, 'P856')
              .map((w) => {
                try {
                  return getRootDomain(new URL(w).hostname);
                } catch {
                  return '';
                }
              })
              .filter(Boolean);
            if (companyRootDomain && websiteRoots.includes(companyRootDomain)) {
              matchedCoId = id;
              break;
            }
            const label = (ent.labels?.en?.value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
            if (!matchedCoId && !companyRootDomain && label === normCompany) {
              matchedCoId = id;
            }
          }

          if (!matchedCoId) return;
          sourcesChecked.add('wikidata');
          const coClaims = entities[matchedCoId]?.claims;
          for (const slug of getClaimStrings(coClaims, 'P4264')) {
            const cLi = normalizeCompanyLinkedIn(`https://www.linkedin.com/company/${slug}`);
            if (cLi) allCompanyLinkedIn.add(cLi);
          }

          const personRoles: Array<{ id: string; role: string }> = [];
          const pushRoleIds = (prop: string, role: string) => {
            for (const pid of getClaimEntityIds(coClaims, prop)) {
              if (!personRoles.some((r) => r.id === pid) && personRoles.length < 4) {
                personRoles.push({ id: pid, role });
              }
            }
          };
          pushRoleIds('P169', 'CEO');
          pushRoleIds('P1037', 'Director / Executive');
          pushRoleIds('P112', 'Founder');
          pushRoleIds('P488', 'Chairperson');

          if (personRoles.length === 0) return;

          const pResp = await fetch(
            `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${personRoles.map((r) => r.id).join('|')}&props=labels|claims&languages=en&format=json`,
            { signal: AbortSignal.timeout(3000), headers: { 'User-Agent': 'LeadGenAI-Lookup/1.0' } }
          );
          if (!pResp.ok) return;
          const pJson = (await pResp.json()) as {
            entities?: Record<
              string,
              {
                labels?: { en?: { value?: string } };
                claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>;
              }
            >;
          };

          const leaderNotes: string[] = [];
          const extraGhLookups: Promise<void>[] = [];
          for (const pr of personRoles) {
            const pEnt = pJson.entities?.[pr.id];
            if (!pEnt) continue;
            const pName = (pEnt.labels?.en?.value ?? '').trim();
            const liIds = getClaimStrings(pEnt.claims, 'P6634');
            const ghIds = getClaimStrings(pEnt.claims, 'P2037');

            const pLinkedIns: string[] = [];
            for (const liSlug of liIds) {
              const pLi = normalizePersonalLinkedIn(`https://www.linkedin.com/in/${liSlug}`);
              if (pLi) {
                allPersonalLinkedIn.add(pLi);
                pLinkedIns.push(pLi);
              }
            }
            if (ghIds[0] && extraGhLookups.length < 2) {
              extraGhLookups.push(
                fetchGitHubUserAndSocials(ghIds[0]).then(({ prof, socials }) => {
                  const em = String(prof?.email ?? '').trim().toLowerCase();
                  const emRoot = em.includes('@') ? getRootDomain(em.split('@')[1] ?? '') : '';
                  if (
                    em &&
                    !isNoiseEmail(em, companyRootDomain) &&
                    (!companyRootDomain || emRoot === companyRootDomain)
                  ) {
                    recordEmail(em, 'wikidata', true);
                  }
                  for (const soc of socials) {
                    const pLi = normalizePersonalLinkedIn(String(soc.url ?? ''));
                    if (pLi) allPersonalLinkedIn.add(pLi);
                  }
                })
              );
            }
            if (pName) {
              knownPersonNames.push(pName);
              leaderNotes.push(
                `${pName} (${pr.role})${pLinkedIns[0] ? ` [LinkedIn: ${pLinkedIns[0]}]` : ''}`
              );
            }
          }
          if (extraGhLookups.length > 0) {
            await Promise.all(extraGhLookups);
          }
          if (leaderNotes.length > 0) {
            textSnippets.push(`[Wikidata Verified Leadership]: ${leaderNotes.join('; ')}`);
          }
        } catch {
          // Non-fatal
        }
      };

      // Task D: Free Wikipedia Public Leadership & External Links Lookup
      const enrichFromWikipedia = async () => {
        try {
          const searchResp = await fetch(
            `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(companyName)}&format=json&srlimit=2`,
            {
              signal: AbortSignal.timeout(3000),
              headers: { 'User-Agent': 'LeadGenAI-Lookup/1.0' },
            }
          );
          if (!searchResp.ok) return;
          const sJson = (await searchResp.json()) as {
            query?: { search?: Array<{ pageid: number; title: string }> };
          };
          const top = sJson.query?.search?.[0];
          if (!top) return;

          const normCompany = companyName.toLowerCase().replace(/[^a-z0-9]/g, '');
          const normTitle = top.title.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!normTitle.includes(normCompany) && !normCompany.includes(normTitle)) {
            return;
          }

          const pageResp = await fetch(
            `https://en.wikipedia.org/w/api.php?action=query&pageids=${top.pageid}&prop=extracts|extlinks&exintro=true&explaintext=true&ellimit=30&format=json`,
            {
              signal: AbortSignal.timeout(3000),
              headers: { 'User-Agent': 'LeadGenAI-Lookup/1.0' },
            }
          );
          if (!pageResp.ok) return;
          const pJson = (await pageResp.json()) as {
            query?: {
              pages?: Record<
                string,
                { extract?: string; extlinks?: Array<{ '*'?: string }> }
              >;
            };
          };
          const pageObj = pJson.query?.pages?.[String(top.pageid)];
          if (!pageObj) return;
          const extract = (pageObj.extract ?? '').trim();
          const extLinks = (pageObj.extlinks ?? []).map((e) => e['*'] ?? '').filter(Boolean);

          const extLinkRoots = extLinks
            .map((l) => {
              try {
                return getRootDomain(new URL(l).hostname);
              } catch {
                return '';
              }
            })
            .filter(Boolean);
          if (companyRootDomain && !extLinkRoots.includes(companyRootDomain)) {
            return;
          }
          sourcesChecked.add('wikipedia');

          for (const link of extLinks) {
            const pLi = normalizePersonalLinkedIn(link);
            if (pLi) allPersonalLinkedIn.add(pLi);
            const cLi = normalizeCompanyLinkedIn(link);
            if (cLi) allCompanyLinkedIn.add(cLi);
          }
          if (extract) {
            textSnippets.push(`[Wikipedia ${top.title}]: ${extract.slice(0, 1800)}`);
          }
        } catch {
          // Non-fatal
        }
      };

      // Task E: Free Hacker News Public Mentions (founder posts with @companyDomain or linkedin.com/in/)
      const enrichFromHN = async () => {
        try {
          if (!companyRootDomain && companyName.length < 3) return;
          const q = companyRootDomain || companyName;
          const hnResp = await fetch(
            `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q)}&hitsPerPage=6`,
            { signal: AbortSignal.timeout(3000) }
          );
          if (!hnResp.ok) return;
          const hnData = (await hnResp.json()) as {
            hits?: Array<{ comment_text?: string; story_text?: string; title?: string; url?: string }>;
          };
          for (const hit of hnData.hits ?? []) {
            const raw = `${hit.title ?? ''} ${hit.story_text ?? ''} ${hit.comment_text ?? ''}`;
            const decoded = raw
              .replace(/&#x2F;/gi, '/')
              .replace(/&amp;/gi, '&')
              .replace(/<[^>]+>/g, ' ');
            if (companyRootDomain && !decoded.toLowerCase().includes(companyRootDomain)) continue;
            const emMatches = decoded.match(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g) ?? [];
            for (const em of emMatches) {
              const emRoot = getRootDomain(em.split('@')[1] ?? '');
              if (!isNoiseEmail(em, companyRootDomain) && (!companyRootDomain || emRoot === companyRootDomain)) {
                recordEmail(em, 'hackernews');
                sourcesChecked.add('hackernews');
              }
            }
            const liMatches =
              decoded.match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-zA-Z0-9._%\-]+/gi) ?? [];
            for (const li of liMatches) {
              const pLi = normalizePersonalLinkedIn(li);
              if (pLi) {
                allPersonalLinkedIn.add(pLi);
                sourcesChecked.add('hackernews');
              }
            }
          }
        } catch {
          // Non-fatal
        }
      };

      // Task F: Free NPM Public Registry Maintainers (surfaces @companyRootDomain emails for software/SaaS/Web3 orgs)
      const enrichFromNpm = async () => {
        try {
          if (!companyRootDomain && companyName.length < 2) return;
          const q = companyRootDomain ? companyRootDomain.split('.')[0] : companyName;
          const npmResp = await fetch(
            `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=4`,
            { signal: AbortSignal.timeout(2500) }
          );
          if (!npmResp.ok) return;
          const npmData = (await npmResp.json()) as {
            objects?: Array<{
              package?: {
                links?: { homepage?: string; repository?: string };
                maintainers?: Array<{ username?: string; email?: string }>;
                publisher?: { username?: string; email?: string };
              };
            }>;
          };
          for (const obj of npmData.objects ?? []) {
            const pkg = obj.package;
            if (!pkg) continue;
            let homeRoot = '';
            if (pkg.links?.homepage) {
              try {
                homeRoot = getRootDomain(new URL(pkg.links.homepage).hostname);
              } catch {
                homeRoot = '';
              }
            }
            const people = [...(pkg.maintainers ?? []), ...(pkg.publisher ? [pkg.publisher] : [])];
            for (const person of people) {
              const em = String(person.email ?? '').trim().toLowerCase();
              if (!em || isNoiseEmail(em, companyRootDomain)) continue;
              const emRoot = getRootDomain(em.split('@')[1] ?? '');
              if (companyRootDomain && emRoot === companyRootDomain) {
                recordEmail(em, 'npm', true);
                sourcesChecked.add('npm');
              } else if (companyRootDomain && homeRoot === companyRootDomain && emRoot === companyRootDomain) {
                recordEmail(em, 'npm', true);
                sourcesChecked.add('npm');
              }
            }
          }
        } catch {
          // Non-fatal
        }
      };

      await Promise.all([
        crawlWebsite(),
        enrichFromGitHub(),
        enrichFromWikidata(),
        enrichFromWikipedia(),
        enrichFromHN(),
        enrichFromNpm(),
      ]);

      // Build token set of known person names discovered across website/GitHub/Wikidata
      const knownPersonTokens = new Set<string>();
      for (const n of knownPersonNames) {
        n.toLowerCase()
          .split(/[^a-z]+/)
          .filter((t) => t.length >= 3)
          .forEach((t) => knownPersonTokens.add(t));
      }

      // Rank emails: Personal first, Role Company Emails second, NEVER help/support/noreply/billing
      const personalEmails: string[] = [];
      const businessDeskEmails: string[] = [];
      const excludedGenericEmails: string[] = [];

      for (const em of allEmails) {
        const tier = classifyEmail(
          em,
          companyRootDomain,
          knownPersonTokens,
          authorVerifiedEmails.has(em)
        );
        if (tier === 'personal') personalEmails.push(em);
        else if (tier === 'business_desk') businessDeskEmails.push(em);
        else excludedGenericEmails.push(em);
      }

      const scoreEmail = (em: string): number => {
        const [rawLocal = '', domain = ''] = em.split('@');
        const baseLocal = rawLocal.split('+')[0];
        const emRoot = getRootDomain(domain);
        let s = 0;
        if (companyRootDomain && emRoot === companyRootDomain) {
          s += 50;
        }
        const roleScore = ROLE_COMPANY_LOCAL_PARTS.get(baseLocal);
        if (roleScore !== undefined) {
          s += roleScore;
        } else if (/^[a-z]+[._-][a-z]+$/.test(baseLocal)) {
          s += 35;
        } else if (/^[a-z]{2,14}$/.test(baseLocal)) {
          s += 25;
        }
        return s;
      };

      personalEmails.sort((a, b) => scoreEmail(b) - scoreEmail(a));
      businessDeskEmails.sort((a, b) => scoreEmail(b) - scoreEmail(a));

      const reliableCandidates = [...personalEmails, ...businessDeskEmails].slice(0, 16);
      const personalLinkedInList = Array.from(allPersonalLinkedIn).slice(0, 10);
      const companyLinkedInUrl = Array.from(allCompanyLinkedIn)[0] ?? '';
      const instagramUrl = Array.from(allInstagramUrls)[0] ?? '';
      const tiktokUrl = Array.from(allTikTokUrls)[0] ?? '';

      let contactName = '';
      let contactNameVerified = false;
      let jobTitle = suggestedTitle;
      let businessEmail = personalEmails[0] ?? businessDeskEmails[0] ?? '';
      let emailReliability: 'personal' | 'business_desk' | 'not_listed' = personalEmails[0]
        ? 'personal'
        : businessDeskEmails[0]
          ? 'business_desk'
          : 'not_listed';
      // STRICT: linkedInUrl MUST ONLY hold a personal /in/ profile, NEVER a /company/ page
      let linkedInUrl = personalLinkedInList[0] ?? '';
      const telegramHandle = '';
      let phone = '';
      let phoneVerified = false;
      let summary = '';
      let lookupModelFallback = false;

      const combinedText = textSnippets.join('\n\n').slice(0, 10000);
      if (
        combinedText.length >= 40 &&
        process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ) {
        try {
          const ai = getGeminiClient();
          const { response: extractResp, usedFallback } = await generateContentWithMeta(
            ai,
            {
              model: GEMINI_MODEL,
              contents: [
                `Target Company: ${companyName}`,
                `Industry: ${industry || 'B2B'} · Location: ${location || 'Unknown'}`,
                `Preferred Decision-Maker Role: ${suggestedTitle}`,
                `Individual person emails observed verbatim: ${personalEmails.join(', ') || 'None'}`,
                `Role company emails observed verbatim: ${businessDeskEmails.join(', ') || 'None'}`,
                `Excluded support/noise addresses: ${excludedGenericEmails.join(', ') || 'None'}`,
                `Personal LinkedIn profiles (/in/...) observed verbatim: ${personalLinkedInList.join(', ') || 'None'}`,
                '',
                'PUBLIC SOURCE TEXT (Website, GitHub, Wikidata, Wikipedia):',
                combinedText,
              ].join('\n'),
              config: {
                systemInstruction:
                  'Extract ONLY real decision-maker contact information explicitly observed verbatim in the provided public source text. For businessEmail, prefer an individual person email when present; otherwise select the best executive or business role company email (e.g. ceo@, founders@, partnerships@, bd@, sales@, enterprise@, growth@, team@, hello@, legal@) from the observed lists. NEVER return support@, help@, noreply@, or billing@ addresses. For linkedInUrl, return ONLY a personal profile URL (/in/...) matching the decision-maker — NEVER return a company LinkedIn URL (/company/...); return empty string if no personal /in/ profile is observed. For phone, return ONLY a phone number appearing verbatim in the source text. For summary, write at most 8-12 words on the person or company role (leave "" if nothing beyond email/links was found — never repeat emails or URLs). NEVER invent or guess an email, phone, LinkedIn URL, or person name.',
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    contactName: { type: Type.STRING },
                    jobTitle: { type: Type.STRING },
                    businessEmail: { type: Type.STRING },
                    linkedInUrl: { type: Type.STRING },
                    phone: { type: Type.STRING },
                    summary: { type: Type.STRING },
                  },
                  required: [
                    'contactName',
                    'jobTitle',
                    'businessEmail',
                    'linkedInUrl',
                    'phone',
                    'summary',
                  ],
                },
              },
            },
            { perAttemptTimeoutMs: 12000, totalBudgetMs: 20000 }
          );
          lookupModelFallback = usedFallback;

          const rawExtract = (extractResp.text ?? '').trim();
          if (rawExtract) {
            const parsedExt = extractJsonFromText(rawExtract) as Record<string, unknown>;
            const aiName = asBoundedStr(parsedExt.contactName, 140);
            const aiTitle = asBoundedStr(parsedExt.jobTitle, 140);
            const aiEmail = asBoundedStr(parsedExt.businessEmail, 254).toLowerCase();
            const aiLi = normalizePersonalLinkedIn(asBoundedStr(parsedExt.linkedInUrl, 300));
            const aiPhone = asBoundedStr(parsedExt.phone, 60);
            const aiSummary = asBoundedStr(parsedExt.summary, 140);

            if (aiName && verifyFullNameInText(aiName, combinedText)) {
              contactName = aiName;
              contactNameVerified = true;
            }
            if (aiTitle) {
              jobTitle = aiTitle;
            }
            if (aiEmail && reliableCandidates.includes(aiEmail)) {
              const aiTier = classifyEmail(
                aiEmail,
                companyRootDomain,
                knownPersonTokens,
                authorVerifiedEmails.has(aiEmail)
              );
              if (aiTier === 'personal' || personalEmails.length === 0) {
                businessEmail = aiEmail;
                emailReliability = aiTier === 'personal' ? 'personal' : 'business_desk';
              }
            }
            if (aiLi && personalLinkedInList.some((u) => u.toLowerCase() === aiLi.toLowerCase())) {
              linkedInUrl = aiLi;
            }
            // Verify phone number strictly against digits observed in public source text
            if (aiPhone && verifyPhoneInText(aiPhone, combinedText)) {
              phone = aiPhone;
              phoneVerified = true;
            }
            if (aiSummary && !/https?:\/\/|@|excluded|not listed/i.test(aiSummary)) {
              summary = aiSummary;
            }
          }
        } catch {
          // Non-fatal: fall back cleanly to deterministic extraction
        }
      }

      // Check MX deliverability of the selected email (and try next candidate if no_mx)
      let emailMxStatus: 'valid' | 'no_mx' | 'unknown' | 'not_checked' = 'not_checked';
      if (businessEmail) {
        emailMxStatus = await verifyEmailMx(businessEmail);
        if (emailMxStatus === 'no_mx') {
          const alternatives = [...personalEmails, ...businessDeskEmails].filter(
            (e) => e !== businessEmail
          );
          let replaced = false;
          for (const alt of alternatives.slice(0, 4)) {
            const altMx = await verifyEmailMx(alt);
            if (altMx !== 'no_mx') {
              businessEmail = alt;
              emailMxStatus = altMx;
              emailReliability = personalEmails.includes(alt) ? 'personal' : 'business_desk';
              replaced = true;
              break;
            }
          }
          if (!replaced) {
            businessEmail = '';
            emailReliability = 'not_listed';
            emailMxStatus = 'no_mx';
          }
        }
      }

      const emailSource: EmailOrigin | 'none' = businessEmail
        ? emailOrigins.get(businessEmail) ?? 'website'
        : 'none';

      // Build Company LinkedIn People section URL + Web Email/LinkedIn search URL
      const linkedInPeopleUrl = companyLinkedInUrl
        ? `${companyLinkedInUrl.replace(/\/+$/, '')}/people/${suggestedTitle ? `?keywords=${encodeURIComponent(suggestedTitle)}` : ''}`
        : `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(
            contactName ? `${contactName} ${companyName}` : `${companyName} ${suggestedTitle}`
          )}`;

      const linkedInPeopleSearch = contactName
        ? `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${contactName} ${companyName}`)}`
        : linkedInPeopleUrl;

      const webSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(
        `"${companyName}" ${companyRootDomain ? `"@${companyRootDomain}"` : ''} (site:linkedin.com/in OR email) ${contactName || suggestedTitle} -support -help`
      )}`;

      const instagramSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(
        `site:instagram.com "${companyName}"`
      )}`;
      const tiktokSearchUrl = `https://www.tiktok.com/search?q=${encodeURIComponent(companyName)}`;

      const hasSiteEmail = businessEmail && emailSource === 'website';
      const lookupStatus:
        | 'found_on_website'
        | 'found_public_sources'
        | 'partial_website'
        | 'not_listed' =
        hasSiteEmail && (linkedInUrl || instagramUrl || tiktokUrl)
          ? 'found_on_website'
          : businessEmail && emailSource !== 'website'
            ? 'found_public_sources'
            : businessEmail || linkedInUrl || instagramUrl || tiktokUrl || contactPageUrl || companyLinkedInUrl
              ? 'partial_website'
              : 'not_listed';

      summary = summary.trim();

      res.json({
        contact: {
          contactName: contactName || `Target: ${jobTitle}`,
          contactNameVerified,
          jobTitle,
          businessEmail,
          emailReliability,
          emailSource,
          emailMxStatus,
          linkedInUrl,
          companyLinkedInUrl,
          linkedInPeopleUrl,
          instagramUrl,
          tiktokUrl,
          instagramSearchUrl,
          tiktokSearchUrl,
          telegramHandle,
          contactPageUrl,
          phone,
          phoneVerified,
          webSearchUrl,
          lookupStatus,
          sourcesChecked: Array.from(sourcesChecked),
          modelFallback: lookupModelFallback,
          summary,
          linkedInPeopleSearch,
        },
      });
    } catch (err) {
      const { status, message } = parseGeminiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await import('vite');
    const viteServer = await vite.createServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      const noopViteClient = [
        'const sheetsMap = new Map();',
        'const linkSheetsMap = new Map();',
        "if (typeof document !== 'undefined') {",
        "  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {",
        "    const id = el.getAttribute('data-vite-dev-id');",
        '    if (id) sheetsMap.set(id, el);',
        '  });',
        '  document.querySelectorAll(\'link[rel="stylesheet"][data-vite-dev-id]\').forEach((el) => {',
        "    const id = el.getAttribute('data-vite-dev-id');",
        '    if (id) linkSheetsMap.set(id, el);',
        '  });',
        '}',
        'let lastInsertedStyle;',
        'export function updateStyle(id, content) {',
        '  if (linkSheetsMap.has(id)) return;',
        '  let style = sheetsMap.get(id);',
        '  if (!style) {',
        "    style = document.createElement('style');",
        "    style.setAttribute('type', 'text/css');",
        "    style.setAttribute('data-vite-dev-id', id);",
        '    style.textContent = content;',
        '    if (!lastInsertedStyle) {',
        '      document.head.appendChild(style);',
        '      setTimeout(() => { lastInsertedStyle = undefined; }, 0);',
        '    } else {',
        "      lastInsertedStyle.insertAdjacentElement('afterend', style);",
        '    }',
        '    lastInsertedStyle = style;',
        '  } else if (style.textContent !== content) {',
        '    style.textContent = content;',
        '  }',
        '  sheetsMap.set(id, style);',
        '}',
        'export function removeStyle(id) {',
        '  if (linkSheetsMap.has(id)) {',
        '    document.querySelectorAll(`link[rel="stylesheet"][data-vite-dev-id="${CSS.escape(id)}"]`).forEach((el) => el.remove());',
        '    linkSheetsMap.delete(id);',
        '  }',
        '  const style = sheetsMap.get(id);',
        '  if (style && style.parentNode) {',
        '    style.parentNode.removeChild(style);',
        '    sheetsMap.delete(id);',
        '  }',
        '}',
        'export function createHotContext() {',
        '  return {',
        '    data: {},',
        '    accept() {},',
        '    acceptExports() {},',
        '    dispose() {},',
        '    prune() {},',
        '    decline() {},',
        '    invalidate() {},',
        '    on() {},',
        '    off() {},',
        '    send() {},',
        '  };',
        '}',
        'export function injectQuery(url, queryToInject) {',
        "  if (url[0] !== '.' && url[0] !== '/') return url;",
        "  const pathname = url.replace(/[?#].*$/, '');",
        "  const { search, hash } = new URL(url, 'http://vite.dev');",
        "  return `${pathname}?${queryToInject}${search ? '&' + search.slice(1) : ''}${hash || ''}`;",
        '}',
        "const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};",
        'export class ErrorOverlay extends BaseElement {}',
      ].join('\n');

      app.get('/@vite/client', (_req, res) => {
        res
          .status(200)
          .set({
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          .send(noopViteClient);
      });
    }

    app.use(viteServer.middlewares);
    app.use('*', async (req, res, next) => {
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        let html = fs.readFileSync(indexPath, 'utf-8');
        html = await viteServer.transformIndexHtml(req.originalUrl, html);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`LeadGen AI server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start LeadGen AI server:', err);
  process.exit(1);
});
