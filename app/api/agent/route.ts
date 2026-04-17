import OpenAI from "openai";

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const MODEL = "gpt-4o-mini";
const MAX_ATTEMPTS = 6;
const PASS_SCORE = 6.5;
const PASS_VOTES = 2;

// ---------- TYPES ----------

export type Verdict = "good" | "bad";
export type Strategy = "refine" | "pivot" | "niche_down" | "reframe";

export interface ClarifyingQuestion {
  id: string;
  question: string;
  why: string;
}

export interface InterviewResult {
  questions: ClarifyingQuestion[];
  enrichedIdea: string;
}

export interface PersonaResult {
  persona: string;
  score: number;
  verdict: Verdict;
  reason: string;
  weakness: string;
  strength: string;
}

export interface EvalResult {
  avgScore: number;
  votes: number;
  passed: boolean;
  results: PersonaResult[];
  coreStrengths: string[];
  topWeakness: string;
}

export interface Reflection {
  strategy: Strategy;
  reasoning: string;
  avoid: string;
  focus: string;
  preserveCore: string;
  icpTarget: string;       // NEW: specific ICP we're targeting this round
  differentiator: string;  // NEW: the one thing that makes this better than free tools
  isDrifting: boolean;
}

export interface AttemptLog {
  attemptNumber: number;
  idea: string;
  eval: EvalResult;
  reflection: Reflection | null;
  newIdea: string | null;
  scoreDelta: number | null; // NEW: score change vs previous attempt
}

export interface AgentState {
  originalIdea: string;
  enrichedIdea: string;
  currentIdea: string;
  bestScore: number;
  bestIdea: string;
  failedAngles: string[];
  failedStrategies: Strategy[];
  strategyHistory: Strategy[];
  coreStrengths: string[];
  attempts: AttemptLog[];
  consecutiveNonImprovement: number;
  lastScore: number;
}

export interface AgentOutput {
  original: { idea: string; eval: EvalResult };
  interview: { questions: ClarifyingQuestion[]; answers: Record<string, string>; enrichedIdea: string } | null;
  attempts: AttemptLog[];
  final: { idea: string; eval: EvalResult } | null;
  passed: boolean;
  totalAttempts: number;
}

// ---------- SAFE PARSE ----------

function safeParse<T>(text: string): T | null {
  try {
    return JSON.parse(
      text.replace(/```json/g, "").replace(/```/g, "").trim()
    ) as T;
  } catch {
    return null;
  }
}

// ---------- STEP 0: INTERVIEW ----------

export async function generateClarifyingQuestions(idea: string): Promise<ClarifyingQuestion[]> {
  const res = await client.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content: `You are an expert at identifying what critical information is missing from SaaS pitches.
Your job: find the 2-3 questions that, if answered, would most change how investors and founders evaluate this idea.
Focus on: WHO specifically benefits most, WHY they can't use free alternatives, and WHAT metric they care about.
Return only valid JSON.`,
      },
      {
        role: "user",
        content: `SaaS idea: "${idea}"

Identify 2-3 questions where the ANSWER would meaningfully change the evaluation score.
Do NOT ask generic questions. Each question must be specific to THIS idea.

Return ONLY this JSON:
{
  "questions": [
    {
      "id": "q1",
      "question": "<specific question>",
      "why": "<one sentence: how the answer changes the evaluation>"
    }
  ]
}`,
      },
    ],
  });

  const parsed = safeParse<{ questions: ClarifyingQuestion[] }>(
    res.choices[0].message.content || ""
  );
  return parsed?.questions ?? [];
}

export async function enrichIdeaWithAnswers(
  idea: string,
  questions: ClarifyingQuestion[],
  answers: Record<string, string>
): Promise<string> {
  const qa = questions
    .map((q) => `Q: ${q.question}\nA: ${answers[q.id] ?? "not provided"}`)
    .join("\n\n");

  const res = await client.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "user",
        content: `You have a SaaS idea and answers to clarifying questions.
Synthesize them into a crisp, investor-ready 2-sentence pitch.

Original idea: "${idea}"

Clarifying answers:
${qa}

Rules:
- Keep the core concept intact
- Naturally weave in the specifics from the answers
- Name a SPECIFIC customer type (not "users" or "businesses")
- Name WHY this beats free alternatives if that came up in answers
- Max 2 sentences
- Return ONLY the enriched pitch. No preamble.`,
      },
    ],
  });

  return (res.choices[0].message.content || idea).trim();
}

// ---------- STEP 1: EVALUATE ----------

async function evaluateIdea(idea: string, state: AgentState): Promise<EvalResult> {
  const avoidCtx =
    state.failedAngles.length > 0
      ? `\nAngles already tried and failed: ${state.failedAngles.slice(-4).join(" | ")}`
      : "";

  const strengthCtx =
    state.coreStrengths.length > 0
      ? `\nKnown strengths to preserve: ${state.coreStrengths.slice(-3).join(" | ")}`
      : "";

  const personas = [
    {
      name: "Skeptical VC Investor",
      focus: "market size, defensibility, competitive moat — is there a real business here?",
      tone: "brutally honest",
      extra: "Score below 6 if the ICP is vague (e.g. 'job seekers', 'SMBs', 'students'). Demand specificity.",
    },
    {
      name: "Serial B2B SaaS Founder",
      focus: "GTM complexity, sales cycle, churn risk, pricing power",
      tone: "brutally honest",
      extra: "Penalise ideas that compete directly with free tools without a clear '10x better' reason.",
    },
    {
      name: "Pragmatic Product Manager",
      focus: "differentiation, pain severity, switching cost, clarity of value prop",
      tone: "honest",
      extra: "Score below 6 if the pitch adds vague features (mentorship, community, long-term strategies) without explaining HOW they work.",
    },
    {
      name: "Contrarian Bull Investor",
      focus: "what conditions make this a massive win, underserved pain, early traction signals",
      tone: "optimistic but rigorous — find WHY this could work",
      extra: "Your unique role: champion the genuine strengths. Reward specificity of ICP and pricing insight. Only score high if there's a real edge.",
    },
  ];

  const calls = personas.map((p) =>
    client.chat.completions
      .create({
        model: MODEL,
        messages: [
          {
            role: "system",
            content: `You are a ${p.tone} ${p.name}. Focus on: ${p.focus}.
${p.extra}
ANTI-REWARD: Do NOT give higher scores just because a pitch sounds polished or mentions more features. Specificity and a clear unfair advantage score higher than eloquent vagueness.
Return only valid JSON.`,
          },
          {
            role: "user",
            content: `Evaluate this SaaS idea:
"${idea}"
${avoidCtx}
${strengthCtx}

Return ONLY this JSON:
{
  "score": <1-10>,
  "verdict": "good" | "bad",
  "reason": "<one sentence — be specific about WHY>",
  "weakness": "<the SINGLE most important thing holding this back — be actionable, not generic>",
  "strength": "<one specific genuine strength — what's actually working>"
}`,
          },
        ],
      })
      .then((res) => {
        const parsed = safeParse<{
          score: number;
          verdict: Verdict;
          reason: string;
          weakness: string;
          strength: string;
        }>(res.choices[0].message.content || "");
        return {
          persona: p.name,
          score: parsed?.score ?? 3,
          verdict: parsed?.verdict ?? "bad",
          reason: parsed?.reason ?? "parse error",
          weakness: parsed?.weakness ?? "unknown",
          strength: parsed?.strength ?? "unclear",
        } as PersonaResult;
      })
  );

  const results = await Promise.all(calls);
  const avgScore =
    Math.round((results.reduce((sum, r) => sum + r.score, 0) / results.length) * 10) / 10;
  const votes = results.filter((r) => r.verdict === "good").length;

  const coreStrengths = results
    .map((r) => r.strength)
    .filter((s) => s && s !== "unclear" && !s.toLowerCase().includes("none"));

  // Find the most common weakness theme
  const topWeakness = results
    .map((r) => r.weakness)
    .filter((w) => w && w !== "unknown")
    .sort((a, b) => {
      // heuristic: shortest = most specific
      return a.length - b.length;
    })[0] ?? "unclear differentiation";

  const passed = votes >= PASS_VOTES && avgScore >= PASS_SCORE;

  return { avgScore, votes, passed, results, coreStrengths, topWeakness };
}

// ---------- STEP 2: REFLECT (smarter) ----------

async function reflect(
  idea: string,
  evalResult: EvalResult,
  state: AgentState
): Promise<Reflection> {
  const weaknesses = evalResult.results
    .map((r) => `[${r.persona}]: "${r.weakness}"`)
    .join("\n");

  const strengths = evalResult.results
    .map((r) => `[${r.persona}]: "${r.strength}"`)
    .join("\n");

  const strategyHistory =
    state.strategyHistory.length > 0
      ? `\nStrategies tried so far: ${state.strategyHistory.join(" → ")}`
      : "";

  const avoidCtx =
    state.failedAngles.length > 0
      ? `\nFramings that failed: ${state.failedAngles.slice(-4).join(" | ")}`
      : "";

  // Force strategy change if the same strategy was used last 2 rounds with no improvement
  const lastTwo = state.strategyHistory.slice(-2);
  const forceDifferentStrategy =
    lastTwo.length === 2 &&
    lastTwo[0] === lastTwo[1] &&
    state.consecutiveNonImprovement >= 1;

  const bannedStrategy = forceDifferentStrategy ? lastTwo[0] : null;
  const banNote = bannedStrategy
    ? `\nCRITICAL: "${bannedStrategy}" was used twice in a row with NO improvement. You MUST pick a DIFFERENT strategy — do NOT use "${bannedStrategy}" again.`
    : "";

  // Drift detection: score not improving for 2+ rounds
  const isDrifting = state.consecutiveNonImprovement >= 2;
  const driftWarning = isDrifting
    ? `\nWARNING: Score has not improved for ${state.consecutiveNonImprovement} consecutive attempts. 
       The core CONCEPT is likely fine. The pitch is drifting toward vague buzzwords.
       FIX: Pick ONE specific ICP segment. Name one concrete reason it beats free tools. Cut all fluff.`
    : "";

  const res = await client.chat.completions.create({
    model: MODEL,
    messages: [
      {
        role: "system",
        content: `You are a rigorous SaaS strategy advisor deciding how to improve a failing pitch.

CORE PRINCIPLE: The path to a higher score is ALWAYS one of:
  1. Sharper ICP — name a SPECIFIC segment, not "job seekers" or "SMBs"
  2. Clearer moat — why this over a free tool? What's the 10x?
  3. Reframe delivery — same solution, different business model entry point

NEVER improve a score by adding features (mentorship, community, long-term strategies, expert insights).
Feature bloat is a guaranteed way to LOWER the score.

Strategy guide:
- refine: core angle is RIGHT, pitch is vague or bloated — sharpen ICP + differentiator, cut everything else
- pivot: core angle is WRONG — different use case or mechanism in same domain  
- niche_down: audience too broad — pick ONE underserved segment with most acute pain
- reframe: delivery model wrong — same solution via different channel/model (API vs app, B2B vs B2C, workflow tool vs platform)

${driftWarning}
${banNote}
Return only valid JSON.`,
      },
      {
        role: "user",
        content: `Current idea: "${idea}"
Original idea: "${state.originalIdea}"
Current score: ${evalResult.avgScore}/10 (best so far: ${state.bestScore}/10)
Score trend: ${state.lastScore > 0 ? (evalResult.avgScore > state.lastScore ? "↑ improving" : evalResult.avgScore < state.lastScore ? "↓ declining" : "→ flat") : "first eval"}

Weaknesses:
${weaknesses}

Genuine strengths to preserve:
${strengths}
${strategyHistory}
${avoidCtx}

Return ONLY this JSON:
{
  "strategy": "refine" | "pivot" | "niche_down" | "reframe",
  "reasoning": "<one sentence: exactly why THIS strategy fits the top weakness>",
  "avoid": "<the specific framing or angle to stop trying>",
  "focus": "<the single most important thing to fix — be concrete>",
  "preserveCore": "<what is genuinely working and must NOT change>",
  "icpTarget": "<the specific customer segment to target in the next version — be specific, e.g. 'tier-2 city CS graduates applying to MNC tech roles'>",
  "differentiator": "<the one thing that beats free alternatives — e.g. 'instant ATS score with line-by-line fix at 1/20th the cost of competitors'>",
  "isDrifting": <true if idea is drifting into buzzword territory, false otherwise>
}`,
      },
    ],
  });

  const parsed = safeParse<Reflection>(res.choices[0].message.content || "");

  // Fallback with smart defaults
  if (!parsed) {
    const scoreBelow55 = evalResult.avgScore < 5.5;
    const defaultStrategy: Strategy =
      bannedStrategy === "niche_down"
        ? "reframe"
        : bannedStrategy === "refine"
        ? "niche_down"
        : scoreBelow55
        ? "niche_down"
        : "refine";

    return {
      strategy: defaultStrategy,
      reasoning: "defaulting based on score and history",
      avoid: "vague feature additions",
      focus: "specific ICP and single differentiator",
      preserveCore: "the core problem being solved",
      icpTarget: "a specific professional segment with acute pain",
      differentiator: "lower price with equivalent quality vs paid competitors",
      isDrifting: isDrifting,
    };
  }

  // Override if banned strategy slipped through
  if (bannedStrategy && parsed.strategy === bannedStrategy) {
    const alternatives: Strategy[] = ["refine", "pivot", "niche_down", "reframe"].filter(
      (s) => s !== bannedStrategy
    ) as Strategy[];
    parsed.strategy = alternatives[0];
    parsed.reasoning += ` [strategy override: ${bannedStrategy} was banned]`;
  }

  return parsed;
}

// ---------- STEP 3: EXECUTE STRATEGY (anti-bloat prompts) ----------

async function executeStrategy(
  strategy: Strategy,
  original: string,
  current: string,
  reflection: Reflection,
  state: AgentState
): Promise<string> {
  const avoidCtx =
    state.failedAngles.length > 0
      ? `\nFramings that failed (do NOT repeat): ${state.failedAngles.slice(-4).join(" | ")}`
      : "";

  const effectiveStrategy = reflection.isDrifting ? "refine" : strategy;

  // Shared anti-bloat rule injected into every prompt
  const ANTI_BLOAT = `
FORBIDDEN — do NOT add any of these (they always lower scores):
- Community features
- Mentorship or coaching
- Long-term career strategies
- Gamification
- Social features
- Vague "expert insights"
- Generic "personalized" claims without explaining HOW

The path to a higher score is: one specific customer + one specific pain + one reason you beat free tools.
That's it. Nothing else.`;

  const prompts: Record<Strategy, string> = {
    refine: `You are sharpening a SaaS pitch. The concept is directionally correct — make it precise.

Original idea: "${original}"
Current version: "${current}"
Target ICP: ${reflection.icpTarget}
Key differentiator: ${reflection.differentiator}
What to fix: ${reflection.focus}
What to keep: ${reflection.preserveCore}
${avoidCtx}

${ANTI_BLOAT}

Your task:
1. Name the ICP more specifically than the current version
2. Make the differentiator sharper — why this over Google Docs or free tools?
3. Cut any feature that doesn't directly serve that ICP
4. Max 2 sentences

Return ONLY the improved pitch. No preamble.`,

    pivot: `You are pivoting a SaaS idea. The current angle is not working — try a different use case in the same domain.

Original idea: "${original}"
Current version (not working): "${current}"
What to fix: ${reflection.focus}
What's working: ${reflection.preserveCore}
Target ICP: ${reflection.icpTarget}
${avoidCtx}

${ANTI_BLOAT}

Your task:
1. Keep the same technical domain/capability
2. Apply it to a DIFFERENT use case or trigger moment where pain is more acute
3. Name a specific ICP and their specific pain
4. Max 2 sentences

Return ONLY the new pitch. No preamble.`,

    niche_down: `You are finding the one segment where this SaaS idea wins decisively.

Current idea (too broad): "${current}"
Original idea: "${original}"
Target ICP: ${reflection.icpTarget}
Key differentiator: ${reflection.differentiator}
What to keep: ${reflection.preserveCore}
${avoidCtx}

${ANTI_BLOAT}

Your task:
1. Pick ONE specific segment — not "job seekers", not "graduates", but e.g. "non-CS graduates applying to analyst roles at Big 4 firms"
2. Explain why THIS segment has the most acute version of the pain
3. Keep the core solution identical
4. Max 2 sentences

Return ONLY the niched pitch. No preamble.`,

    reframe: `You are reframing how a SaaS solution enters the market.

Original idea: "${original}"
Current version: "${current}"
What to fix: ${reflection.focus}
Key differentiator: ${reflection.differentiator}
Target ICP: ${reflection.icpTarget}
${avoidCtx}

${ANTI_BLOAT}

Your task:
1. Keep the CORE SOLUTION intact
2. Change the entry point or delivery model — examples:
   - B2B2C (sell to universities who give it to students)
   - API (sell to career platforms, not directly to users)
   - Freemium with a hard paywall at the moment of highest pain
   - White-label for HR/recruiting tools
3. Explain why the new model removes the moat/GTM concern
4. Max 2 sentences

Return ONLY the reframed pitch. No preamble.`,
  };

  const res = await client.chat.completions.create({
    model: MODEL,
    messages: [{ role: "user", content: prompts[effectiveStrategy] }],
  });

  return (res.choices[0].message.content || current).trim();
}

// ---------- MAIN AGENT ----------

export async function runSaaSAgent(
  idea: string,
  answers?: Record<string, string>,
  questions?: ClarifyingQuestion[]
): Promise<AgentOutput> {
  let enrichedIdea = idea;
  let interviewData: AgentOutput["interview"] = null;

  if (answers && questions && questions.length > 0) {
    enrichedIdea = await enrichIdeaWithAnswers(idea, questions, answers);
    interviewData = { questions, answers, enrichedIdea };
  }

  const state: AgentState = {
    originalIdea: idea,
    enrichedIdea,
    currentIdea: enrichedIdea,
    bestScore: 0,
    bestIdea: enrichedIdea,
    failedAngles: [],
    failedStrategies: [],
    strategyHistory: [],
    coreStrengths: [],
    attempts: [],
    consecutiveNonImprovement: 0,
    lastScore: 0,
  };

  const originalEval = await evaluateIdea(enrichedIdea, state);
  state.coreStrengths.push(...originalEval.coreStrengths);
  state.bestScore = originalEval.avgScore;
  state.lastScore = originalEval.avgScore;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const evalResult = await evaluateIdea(state.currentIdea, state);
    const scoreDelta = evalResult.avgScore - state.lastScore;

    // Track best idea
    if (evalResult.avgScore > state.bestScore) {
      state.bestScore = evalResult.avgScore;
      state.bestIdea = state.currentIdea;
      state.consecutiveNonImprovement = 0;
    } else {
      state.consecutiveNonImprovement++;
    }

    state.coreStrengths.push(...evalResult.coreStrengths);

    if (evalResult.passed) {
      state.attempts.push({
        attemptNumber: attempt,
        idea: state.currentIdea,
        eval: evalResult,
        reflection: null,
        newIdea: null,
        scoreDelta,
      });
      return {
        original: { idea, eval: originalEval },
        interview: interviewData,
        attempts: state.attempts,
        final: { idea: state.currentIdea, eval: evalResult },
        passed: true,
        totalAttempts: attempt,
      };
    }

    const reflection = await reflect(state.currentIdea, evalResult, state);
    state.failedAngles.push(reflection.avoid);
    state.strategyHistory.push(reflection.strategy);
    state.lastScore = evalResult.avgScore;

    const newIdea = await executeStrategy(
      reflection.strategy,
      enrichedIdea,
      state.currentIdea,
      reflection,
      state
    );

    state.attempts.push({
      attemptNumber: attempt,
      idea: state.currentIdea,
      eval: evalResult,
      reflection,
      newIdea,
      scoreDelta,
    });

    state.currentIdea = newIdea;
  }

  // Return best idea found even if it didn't pass
  return {
    original: { idea, eval: originalEval },
    interview: interviewData,
    attempts: state.attempts,
    final: null,
    passed: false,
    totalAttempts: MAX_ATTEMPTS,
  };
}

// ---------- API ROUTE ----------

export async function POST(req: Request) {
  try {
    const body = await req.json();

    if (body.phase === "interview") {
      const { idea } = body;
      if (!idea || typeof idea !== "string" || idea.trim().length < 10) {
        return Response.json({ error: "Please provide a valid idea (min 10 characters)" }, { status: 400 });
      }
      const questions = await generateClarifyingQuestions(idea.trim());
      return Response.json({ questions });
    }

    if (body.phase === "validate") {
      const { idea, answers, questions } = body;
      if (!idea || typeof idea !== "string" || idea.trim().length < 10) {
        return Response.json({ error: "Please provide a valid idea (min 10 characters)" }, { status: 400 });
      }
      const result = await runSaaSAgent(idea.trim(), answers, questions);
      return Response.json(result);
    }

    const { idea } = body;
    if (!idea || typeof idea !== "string" || idea.trim().length < 10) {
      return Response.json({ error: "Please provide a valid idea (min 10 characters)" }, { status: 400 });
    }
    const result = await runSaaSAgent(idea.trim());
    return Response.json(result);

  } catch (err: any) {
    return Response.json({ error: err.message }, { status: 500 });
  }
}