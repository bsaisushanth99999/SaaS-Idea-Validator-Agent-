"use client";

import { useEffect, useRef, useState } from "react";

// ---------- TYPES ----------

interface ClarifyingQuestion {
  id: string;
  question: string;
  why: string;
}

interface PersonaResult {
  persona: string;
  score: number;
  verdict: "good" | "bad";
  reason: string;
  weakness: string;
  strength: string;
}

interface EvalResult {
  avgScore: number;
  votes: number;
  passed: boolean;
  results: PersonaResult[];
  coreStrengths: string[];
  topWeakness: string;
}

interface Reflection {
  strategy: "refine" | "pivot" | "niche_down" | "reframe";
  reasoning: string;
  avoid: string;
  focus: string;
  preserveCore: string;
  icpTarget: string;
  differentiator: string;
  isDrifting: boolean;
}

interface AttemptLog {
  attemptNumber: number;
  idea: string;
  eval: EvalResult;
  reflection: Reflection | null;
  newIdea: string | null;
  scoreDelta: number | null;
}

interface AgentOutput {
  original: { idea: string; eval: EvalResult };
  interview: {
    questions: ClarifyingQuestion[];
    answers: Record<string, string>;
    enrichedIdea: string;
  } | null;
  attempts: AttemptLog[];
  final: { idea: string; eval: EvalResult } | null;
  passed: boolean;
  totalAttempts: number;
}

type SaveValidationResponse = {
  ok?: boolean;
  id?: string;
  db?: string;
  collection?: string;
  createdAt?: string;
  error?: string;
};

type AppPhase = "input" | "interview" | "validating" | "done";

// ---------- THEME ----------

const STRATEGY_META: Record<string, { label: string; color: string; bg: string; border: string }> = {
  refine: { label: "Refine", color: "#60a5fa", bg: "rgba(96,165,250,0.08)", border: "rgba(96,165,250,0.2)" },
  pivot: { label: "Pivot", color: "#f472b6", bg: "rgba(244,114,182,0.08)", border: "rgba(244,114,182,0.2)" },
  niche_down: { label: "Niche Down", color: "#34d399", bg: "rgba(52,211,153,0.08)", border: "rgba(52,211,153,0.2)" },
  reframe: { label: "Reframe", color: "#fbbf24", bg: "rgba(251,191,36,0.08)", border: "rgba(251,191,36,0.2)" },
};

const PERSONA_COLOR: Record<string, string> = {
  "Skeptical VC Investor": "#f87171",
  "Serial B2B SaaS Founder": "#fbbf24",
  "Pragmatic Product Manager": "#60a5fa",
  "Contrarian Bull Investor": "#34d399",
};

const T = {
  bg: {
    page: "linear-gradient(180deg, #0b1220 0%, #0f172a 55%, #101a32 100%)",
    card: "#101b31",
    panel: "#16243f",
    panelMuted: "#142038",
  },
  text: {
    primary: "#f8fbff",
    secondary: "rgba(248,251,255,0.9)",
    muted: "rgba(231,240,255,0.84)",
    subtle: "rgba(221,234,255,0.74)",
  },
  border: {
    soft: "rgba(148,179,225,0.42)",
    muted: "rgba(148,179,225,0.3)",
  },
};

const PHASE_ORDER: AppPhase[] = ["input", "interview", "validating", "done"];
const PHASE_LABEL: Record<AppPhase, string> = {
  input: "Idea",
  interview: "Interview",
  validating: "Evaluation",
  done: "Result",
};

const VOICE_LANG = "en-US";
type AnnyangApi = {
  start: (options?: { autoRestart?: boolean; continuous?: boolean }) => void;
  abort: () => void;
  setLanguage: (language: string) => void;
  addCallback: (name: string, callback: (...args: any[]) => void) => void;
  removeCallback: (name: string, callback?: (...args: any[]) => void) => void;
};

// ---------- SUB-COMPONENTS ----------

function ScoreBar({ score, size = "md" }: { score: number; size?: "sm" | "md" }) {
  const pct = Math.round((score / 10) * 100);
  const color = score >= 6.5 ? "#34d399" : score >= 5 ? "#fbbf24" : "#f87171";
  const h = size === "sm" ? 2 : 3;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <div style={{ flex: 1, height: h, background: T.border.muted, borderRadius: 999, overflow: "hidden" }}>
        <div style={{
          width: `${pct}%`, height: "100%",
          background: `linear-gradient(90deg, ${color}, rgba(255,255,255,0.95))`,
          borderRadius: 999, transition: "width 0.6s ease",
          boxShadow: `0 0 12px ${color}66`,
        }} />
      </div>
      <span style={{ fontSize: 12, color, fontFamily: "'JetBrains Mono', monospace", minWidth: 30, textAlign: "right" }}>
        {score.toFixed(1)}
      </span>
    </div>
  );
}

function ScoreDelta({ delta }: { delta: number | null }) {
  if (delta === null) return null;
  const pos = delta > 0;
  const zero = delta === 0;
  const color = pos ? "#34d399" : zero ? T.text.subtle : "#f87171";
  const sign = pos ? "+" : "";
  return (
    <span style={{
      fontSize: 10, padding: "2px 6px", borderRadius: 4,
      background: pos ? "rgba(52,211,153,0.14)" : zero ? T.bg.panel : "rgba(248,113,113,0.14)",
      color, border: `0.5px solid ${color}44`,
      fontFamily: "'JetBrains Mono', monospace",
    }}>
      {sign}{delta.toFixed(1)}
    </span>
  );
}

function Tag({ label, color, bg, border }: { label: string; color: string; bg: string; border: string }) {
  return (
    <span style={{
      fontSize: 9, padding: "3px 8px", borderRadius: 999,
      border: `0.5px solid ${border}`, background: bg, color,
      fontFamily: "'JetBrains Mono', monospace",
      letterSpacing: "0.08em", textTransform: "uppercase" as const, fontWeight: 600,
    }}>
      {label}
    </span>
  );
}

function IcpPill({ label }: { label: string }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4,
      fontSize: 10, padding: "3px 9px", borderRadius: 999,
      background: "rgba(96,165,250,0.08)", border: "0.5px solid rgba(96,165,250,0.25)",
      color: "#93c5fd", fontFamily: "'JetBrains Mono', monospace",
      maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" as const,
    }}>
      <span style={{ opacity: 0.5 }}>ICP →</span> {label}
    </span>
  );
}

function DiffPill({ label }: { label: string }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 4,
      fontSize: 10, padding: "3px 9px", borderRadius: 999,
      background: "rgba(251,191,36,0.07)", border: "0.5px solid rgba(251,191,36,0.2)",
      color: "#fcd34d", fontFamily: "'JetBrains Mono', monospace",
      maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" as const,
    }}>
      <span style={{ opacity: 0.5 }}>edge →</span> {label}
    </span>
  );
}

function PersonaRow({ r }: { r: PersonaResult }) {
  const color = PERSONA_COLOR[r.persona] ?? T.text.primary;
  const short = r.persona.split(" ")[0];
  return (
    <div style={{ padding: "10px 0", borderBottom: `0.5px solid ${T.border.muted}` }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <span style={{ fontSize: 10, color, fontFamily: "'JetBrains Mono', monospace", fontWeight: 600 }}>{short}</span>
        <span style={{
          fontSize: 9, padding: "1px 6px", borderRadius: 2,
          background: r.verdict === "good" ? "rgba(52,211,153,0.1)" : "rgba(248,113,113,0.1)",
          color: r.verdict === "good" ? "#34d399" : "#f87171",
          border: `0.5px solid ${r.verdict === "good" ? "rgba(52,211,153,0.25)" : "rgba(248,113,113,0.25)"}`,
          fontFamily: "'JetBrains Mono', monospace", textTransform: "uppercase" as const,
        }}>
          {r.verdict}
        </span>
        <span style={{ marginLeft: "auto", fontSize: 13, color, fontFamily: "'JetBrains Mono', monospace", fontWeight: 700 }}>
          {r.score}
        </span>
      </div>
      <p style={{ fontSize: 11, color: T.text.muted, lineHeight: 1.5, margin: "0 0 4px" }}>{r.reason}</p>
      {r.weakness && r.weakness !== "none significant" && (
        <p style={{ fontSize: 10, color: "#f87171", margin: "2px 0 0", opacity: 0.8 }}>⚠ {r.weakness}</p>
      )}
      {r.strength && r.strength !== "unclear" && (
        <p style={{ fontSize: 10, color: "#34d399", margin: "2px 0 0", opacity: 0.8 }}>✦ {r.strength}</p>
      )}
    </div>
  );
}

function AttemptCard({ attempt, prevScore }: { attempt: AttemptLog; prevScore: number | null }) {
  const [open, setOpen] = useState(false);
  const strategy = attempt.reflection?.strategy;
  const meta = strategy ? STRATEGY_META[strategy] : null;
  const passed = attempt.eval.passed;
  const delta = prevScore !== null ? +(attempt.eval.avgScore - prevScore).toFixed(1) : null;

  return (
    <div style={{
      border: `0.5px solid ${passed ? "rgba(52,211,153,0.35)" : T.border.soft}`,
      borderRadius: 10, overflow: "hidden",
      background: passed ? "rgba(52,211,153,0.08)" : T.bg.panelMuted,
    }}>
      {/* Header row */}
      <div onClick={() => setOpen(!open)} style={{ padding: "13px 15px", cursor: "pointer", userSelect: "none" as const }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 7 }}>
          <span style={{ fontSize: 10, color: T.text.subtle, fontFamily: "'JetBrains Mono', monospace" }}>
            #{attempt.attemptNumber}
          </span>
          {meta && <Tag label={meta.label} color={meta.color} bg={meta.bg} border={meta.border} />}
          {attempt.reflection?.isDrifting && (
            <Tag label="anchored" color="#fbbf24" bg="rgba(251,191,36,0.08)" border="rgba(251,191,36,0.2)" />
          )}
          {passed && <Tag label="passed" color="#34d399" bg="rgba(52,211,153,0.1)" border="rgba(52,211,153,0.3)" />}
          <ScoreDelta delta={delta} />
          <span style={{ marginLeft: "auto", fontSize: 10, color: T.text.subtle }}>{open ? "▲" : "▼"}</span>
        </div>

        <p style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.55, margin: "0 0 5px" }}>
          {attempt.idea}
        </p>

        {/* ICP + Differentiator pills from reflection */}
        {attempt.reflection && (
          <div style={{ display: "flex", flexWrap: "wrap" as const, gap: 6, margin: "6px 0 8px" }}>
            {attempt.reflection.icpTarget && (
              <IcpPill label={attempt.reflection.icpTarget} />
            )}
            {attempt.reflection.differentiator && (
              <DiffPill label={attempt.reflection.differentiator} />
            )}
          </div>
        )}

        {attempt.reflection?.reasoning && (
          <p style={{ fontSize: 11, color: T.text.subtle, lineHeight: 1.5, margin: "0 0 8px", fontStyle: "italic" }}>
            → {attempt.reflection.reasoning}
          </p>
        )}

        <ScoreBar score={attempt.eval.avgScore} />
      </div>

      {/* Expanded section */}
      {open && (
        <div style={{ borderTop: `0.5px solid ${T.border.muted}`, padding: "12px 15px", background: "#0d1529" }}>
          {/* Top weakness callout */}
          {attempt.eval.topWeakness && attempt.eval.topWeakness !== "unclear differentiation" && (
            <div style={{
              marginBottom: 12, padding: "8px 12px", borderRadius: 7,
              background: "rgba(248,113,113,0.12)", border: "0.5px solid rgba(248,113,113,0.35)",
            }}>
              <p style={{ fontSize: 9, color: "rgba(248,113,113,0.85)", margin: "0 0 3px", fontFamily: "'JetBrains Mono', monospace", textTransform: "uppercase" as const, letterSpacing: "0.08em" }}>
                top blocker
              </p>
              <p style={{ fontSize: 11, color: "#fecaca", margin: 0, lineHeight: 1.5 }}>
                {attempt.eval.topWeakness}
              </p>
            </div>
          )}

          {/* Persona vote chips */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" as const, marginBottom: 12 }}>
            {attempt.eval.results.map((r, i) => {
              const color = PERSONA_COLOR[r.persona] ?? T.text.primary;
              return (
                <div key={i} style={{
                  fontSize: 10, padding: "3px 8px", borderRadius: 4,
                  border: `0.5px solid ${r.verdict === "good" ? "rgba(52,211,153,0.3)" : "rgba(248,113,113,0.3)"}`,
                  background: r.verdict === "good" ? "rgba(52,211,153,0.06)" : "rgba(248,113,113,0.06)",
                  color, fontFamily: "'JetBrains Mono', monospace",
                }}>
                  {r.persona.split(" ")[0]} {r.verdict === "good" ? "✓" : "✗"} {r.score}
                </div>
              );
            })}
          </div>

          {/* Per-persona breakdown */}
          <div>
            {attempt.eval.results.map((r, i) => <PersonaRow key={i} r={r} />)}
          </div>

          {/* Agent reasoning */}
          {attempt.reflection && (
            <div style={{
              marginTop: 12, padding: "10px 12px", borderRadius: 7,
              background: T.bg.panel, border: `0.5px solid ${T.border.soft}`,
            }}>
              <p style={{ fontSize: 9, color: T.text.subtle, marginBottom: 8, fontFamily: "'JetBrains Mono', monospace", textTransform: "uppercase" as const, letterSpacing: "0.08em" }}>
                agent reasoning
              </p>
              <div style={{ display: "flex", flexDirection: "column" as const, gap: 4 }}>
                {([
                  ["focus", attempt.reflection.focus],
                  ["avoid", attempt.reflection.avoid],
                  ["preserve", attempt.reflection.preserveCore],
                  ["icp", attempt.reflection.icpTarget],
                  ["edge", attempt.reflection.differentiator],
                ] as [string, string][]).map(([label, val]) => val && (
                  <p key={label} style={{ fontSize: 11, color: T.text.muted, lineHeight: 1.55, margin: 0 }}>
                    <span style={{ color: T.text.subtle, fontFamily: "'JetBrains Mono', monospace" }}>{label} → </span>
                    {val}
                  </p>
                ))}
              </div>
            </div>
          )}

          {attempt.newIdea && (
            <div style={{ marginTop: 10 }}>
              <p style={{ fontSize: 9, color: T.text.subtle, marginBottom: 4, fontFamily: "'JetBrains Mono', monospace" }}>next iteration →</p>
              <p style={{ fontSize: 12, color: T.text.muted, lineHeight: 1.5, fontStyle: "italic", margin: 0 }}>
                {attempt.newIdea}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- LOADING TICKER ----------

const LOADING_STEPS = [
  "running 4-persona evaluation...",
  "skeptic sharpening critique...",
  "bull investor finding your edge...",
  "strategist picking next move...",
  "generating sharpened pitch...",
  "re-evaluating with new angle...",
];

function LoadingTicker({ active }: { active: boolean }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setStep((p) => (p + 1) % LOADING_STEPS.length), 1200);
    return () => clearInterval(id);
  }, [active]);
  if (!active) return null;
  return (
    <div style={{
      display: "flex", flexDirection: "column" as const, gap: 6,
      padding: "16px 14px", background: T.bg.panelMuted,
      border: `0.5px solid ${T.border.muted}`, borderRadius: 12,
    }}>
      {LOADING_STEPS.map((msg, i) => (
        <div key={i} style={{
          fontSize: 11, fontStyle: "italic", transition: "color 0.4s",
          fontFamily: "'JetBrains Mono', monospace",
          color: i <= step ? T.text.secondary : T.text.subtle,
        }}>
          {i < step ? "✓ " : i === step ? "· " : "  "}{msg}
        </div>
      ))}
    </div>
  );
}

// ---------- MAIN PAGE ----------

export default function Home() {
  const [idea, setIdea] = useState("");
  const [phase, setPhase] = useState<AppPhase>("input");
  const [questions, setQuestions] = useState<ClarifyingQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<AgentOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveInfo, setSaveInfo] = useState<string | null>(null);
  const [saveDebug, setSaveDebug] = useState<string | null>(null);
  const [savedRecordId, setSavedRecordId] = useState<string | null>(null);
  const [activeVoiceField, setActiveVoiceField] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [hasMounted, setHasMounted] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const activeVoiceFieldRef = useRef<string | null>(null);
  const annyangRef = useRef<AnnyangApi | null>(null);
  const speechUiReady = hasMounted && speechSupported;

  const stopVoiceInput = async () => {
    annyangRef.current?.abort();
    setIsListening(false);
    setActiveVoiceField(null);
  };

  const startVoiceInput = async (fieldId: string) => {
    if (!speechUiReady || !annyangRef.current) {
      setError("Speech-to-text not supported. Try Chrome or Edge.");
      return;
    }
    if (isListening) annyangRef.current.abort();
    setError(null);
    setActiveVoiceField(fieldId);
    try {
      annyangRef.current.setLanguage(VOICE_LANG);
      annyangRef.current.start({ autoRestart: true, continuous: true });
    } catch {
      setActiveVoiceField(null);
      setIsListening(false);
      setError("Could not start microphone. Allow mic access and try again.");
    }
  };

  useEffect(() => { setHasMounted(true); }, []);
  useEffect(() => { activeVoiceFieldRef.current = activeVoiceField; }, [activeVoiceField]);

  useEffect(() => {
    if (!hasMounted) return;
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void import("annyang").then((mod) => {
      if (cancelled) return;
      const api = (mod.default ?? mod) as unknown as AnnyangApi | undefined;
      if (!api) { setSpeechSupported(false); return; }
      annyangRef.current = api;
      setSpeechSupported(true);
      api.setLanguage(VOICE_LANG);

      const handleResult = (phrases: string[]) => {
        const spoken = (phrases?.[0] ?? "").trim();
        if (!spoken) return;
        const target = activeVoiceFieldRef.current;
        if (!target) return;
        if (target === "idea") {
          setIdea((p) => `${p}${p.trim() ? " " : ""}${spoken}`.trim());
          return;
        }
        setAnswers((p) => ({
          ...p,
          [target]: `${p[target] ?? ""}${(p[target] ?? "").trim() ? " " : ""}${spoken}`.trim(),
        }));
      };

      const handleStart = () => setIsListening(true);
      const handleEnd = () => { setIsListening(false); setActiveVoiceField(null); };
      const handleError = () => { setIsListening(false); setActiveVoiceField(null); setError("Speech error. Check mic permission."); };

      api.addCallback("result", handleResult);
      api.addCallback("start", handleStart);
      api.addCallback("end", handleEnd);
      api.addCallback("error", handleError);

      cleanup = () => {
        api.abort();
        api.removeCallback("result", handleResult);
        api.removeCallback("start", handleStart);
        api.removeCallback("end", handleEnd);
        api.removeCallback("error", handleError);
        annyangRef.current = null;
      };
    }).catch(() => setSpeechSupported(false));
    return () => { cancelled = true; cleanup?.(); };
  }, [hasMounted]);

  const startInterview = async () => {
    if (idea.trim().length < 10) return;
    if (isListening) await stopVoiceInput();
    setError(null);
    setSaveInfo(null);
    setSaveDebug(null);
    setSavedRecordId(null);
    setPhase("validating");
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phase: "interview", idea }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setQuestions(data.questions ?? []);
      setPhase("interview");
    } catch (e: any) { setError(e.message); setPhase("input"); }
  };

  const runValidation = async (withAnswers: boolean) => {
    if (isListening) await stopVoiceInput();
    setPhase("validating");
    setError(null);
    setSaveInfo(null);
    setSaveDebug(null);
    setSavedRecordId(null);
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phase: "validate",
          idea,
          questions: withAnswers ? questions : [],
          answers: withAnswers ? answers : {},
        }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setResult(data);
      setPhase("done");
    } catch (e: any) { setError(e.message); setPhase("interview"); }
  };

  const reset = () => {
    if (isListening) void stopVoiceInput();
    setPhase("input"); setIdea(""); setQuestions([]);
    setAnswers({}); setResult(null); setError(null);
    setSaveInfo(null); setSaveDebug(null); setSavedRecordId(null); setIsSaving(false);
  };

  const saveValidation = async () => {
    if (!result || isSaving || savedRecordId) return;
    setIsSaving(true);
    setSaveInfo(null);
    setSaveDebug(null);
    try {
      const res = await fetch("/api/validations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idea,
          result,
        }),
      });
      const data = (await res.json()) as SaveValidationResponse;
      if (!res.ok || data.error) {
        throw new Error(data.error || `Failed to save validation (status ${res.status}).`);
      }
      setSavedRecordId(data.id ?? null);
      setSaveInfo("Saved to Mongo Atlas.");
      setSaveDebug(
        `saved_id=${data.id} | db=${data.db ?? "unknown"} | collection=${data.collection ?? "unknown"} | createdAt=${data.createdAt ?? "n/a"}`
      );
    } catch (e: any) {
      setSaveInfo(e.message || "Save failed.");
      setSaveDebug("Save failed before insert. Check API/server logs for [validations.save] insert_error.");
    } finally {
      setIsSaving(false);
    }
  };

  const allAnswered = questions.length > 0 && questions.every((q) => (answers[q.id] ?? "").trim().length > 3);
  const activePhaseIdx = PHASE_ORDER.indexOf(phase);

  const primaryBtn = {
    padding: "10px 20px", borderRadius: 10,
    fontSize: 12, fontFamily: "'JetBrains Mono', monospace",
    letterSpacing: "0.03em", border: "none", transition: "all 0.2s",
  } as const;

  const secondaryBtn = {
    padding: "10px 16px", borderRadius: 10,
    fontSize: 11, fontFamily: "'JetBrains Mono', monospace",
    letterSpacing: "0.03em", border: `0.5px solid ${T.border.soft}`,
    background: T.bg.panel, color: T.text.muted, cursor: "pointer",
  } as const;

  const voiceBtn = {
    border: `0.5px solid ${T.border.soft}`,
    background: T.bg.panel,
    color: T.text.secondary, borderRadius: 8,
    fontSize: 10, padding: "6px 10px",
    fontFamily: "'JetBrains Mono', monospace",
    letterSpacing: "0.04em",
    textTransform: "uppercase" as const,
    cursor: "pointer",
  } as const;

  // Compute score series for delta display
  const scoreHistory = result
    ? [result.original.eval.avgScore, ...result.attempts.map((a) => a.eval.avgScore)]
    : [];

  return (
    <div style={{
      minHeight: "100vh", background: T.bg.page,
      color: T.text.primary, fontFamily: "'DM Sans', sans-serif",
      padding: "48px 20px 80px", position: "relative", overflow: "hidden",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600;700&family=DM+Sans:wght@300;400;500&display=swap');
        * { box-sizing: border-box; }
        body { background: #0b1220; }
        textarea:focus, input:focus { outline: none; }
        textarea::placeholder { color: rgba(221,234,255,0.62); }
        textarea { scrollbar-width: thin; scrollbar-color: rgba(148,179,225,0.35) transparent; }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-thumb { background: rgba(148,179,225,0.35); border-radius: 2px; }
      `}</style>

      {/* Background accents */}
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 0 }}>
        <div style={{ position: "absolute", width: 360, height: 360, borderRadius: "50%", background: "radial-gradient(circle, rgba(56,189,248,0.16), transparent 70%)", top: -120, left: -120 }} />
        <div style={{ position: "absolute", width: 420, height: 420, borderRadius: "50%", background: "radial-gradient(circle, rgba(99,102,241,0.12), transparent 68%)", top: "18%", right: -180 }} />
      </div>

      <div style={{ maxWidth: 780, margin: "0 auto", position: "relative", zIndex: 1 }}>
        <div style={{
          background: T.bg.card, border: `1px solid ${T.border.soft}`,
          borderRadius: 20, boxShadow: "0 30px 70px rgba(2,6,23,0.45)",
          padding: "32px 24px 30px",
        }}>

          {/* Header */}
          <div style={{ marginBottom: 28 }}>
            <Tag label="SaaS Validator" color="#38bdf8" bg="rgba(56,189,248,0.1)" border="rgba(56,189,248,0.25)" />
            <h1 style={{ fontSize: 28, lineHeight: 1.15, fontWeight: 600, letterSpacing: "-0.03em", color: T.text.primary, margin: "14px 0 8px" }}>
              Validate ideas with multi-persona signal
            </h1>
            <p style={{ fontSize: 14, color: T.text.secondary, margin: 0, lineHeight: 1.55 }}>
              Guided interview → 4-persona scoring → smart iteration toward a sharper pitch.
            </p>
          </div>

          {/* Phase breadcrumb */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 8, marginBottom: 30 }}>
            {PHASE_ORDER.map((step, idx) => (
              <div key={step} style={{
                borderRadius: 10,
                border: `1px solid ${idx <= activePhaseIdx ? "rgba(56,189,248,0.5)" : T.border.muted}`,
                background: idx <= activePhaseIdx ? "rgba(56,189,248,0.2)" : T.bg.panelMuted,
                color: idx <= activePhaseIdx ? "#bae6fd" : T.text.subtle,
                fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase" as const,
                fontFamily: "'JetBrains Mono', monospace", padding: "8px 10px", textAlign: "center" as const,
              }}>
                {PHASE_LABEL[step]}
              </div>
            ))}
          </div>

          {hasMounted && !speechSupported && (
            <div style={{
              marginBottom: 16, padding: "9px 12px", borderRadius: 10,
              border: "0.5px solid rgba(251,191,36,0.35)", background: "rgba(251,191,36,0.1)",
              color: "rgba(251,191,36,0.92)", fontSize: 10, fontFamily: "'JetBrains Mono', monospace",
            }}>
              speech-to-text not supported. use chrome/edge for mic dictation.
            </div>
          )}

          {/* ── INPUT ── */}
          {phase === "input" && (
            <div>
              <textarea
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                placeholder="describe your SaaS idea — rough notes are fine..."
                rows={4}
                style={{
                  width: "100%", padding: "14px 16px",
                  background: T.bg.panel, border: `0.5px solid ${T.border.soft}`,
                  borderRadius: 12, color: T.text.primary, fontSize: 14,
                  lineHeight: 1.65, resize: "vertical" as const,
                  fontFamily: "'DM Sans', sans-serif",
                }}
              />
              {speechUiReady && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
                  {isListening && activeVoiceField === "idea" ? (
                    <button onClick={() => void stopVoiceInput()}
                      style={{ ...voiceBtn, color: "#f87171", border: "0.5px solid rgba(248,113,113,0.45)", background: "rgba(248,113,113,0.12)" }}>
                      stop mic
                    </button>
                  ) : (
                    <button onClick={() => void startVoiceInput("idea")}
                      style={{ ...voiceBtn, color: "#7dd3fc", border: "0.5px solid rgba(56,189,248,0.45)", background: "rgba(56,189,248,0.1)" }}>
                      mic dictation
                    </button>
                  )}
                  <span style={{ fontSize: 10, color: T.text.subtle, fontFamily: "'JetBrains Mono', monospace" }}>
                    {isListening && activeVoiceField === "idea" ? "listening..." : "speak to fill this field"}
                  </span>
                </div>
              )}
              <div style={{ display: "flex", gap: 10, marginTop: 12, alignItems: "center" }}>
                <button
                  onClick={startInterview}
                  disabled={idea.trim().length < 10}
                  style={{
                    ...primaryBtn,
                    background: idea.trim().length >= 10 ? "linear-gradient(135deg, #38bdf8, #60a5fa)" : T.bg.panel,
                    color: idea.trim().length >= 10 ? "#061321" : T.text.subtle,
                    cursor: idea.trim().length >= 10 ? "pointer" : "not-allowed",
                    boxShadow: idea.trim().length >= 10 ? "0 8px 28px rgba(56,189,248,0.35)" : "none",
                  }}
                >
                  validate →
                </button>
                <span style={{ fontSize: 11, color: T.text.subtle, fontFamily: "'JetBrains Mono', monospace" }}>
                  we'll ask a few questions first
                </span>
              </div>
            </div>
          )}

          {/* ── INTERVIEW ── */}
          {phase === "interview" && questions.length > 0 && (
            <div>
              <div style={{ marginBottom: 28 }}>
                <span style={{ fontSize: 9, fontFamily: "'JetBrains Mono', monospace", color: T.text.subtle, textTransform: "uppercase" as const, letterSpacing: "0.1em" }}>
                  your idea
                </span>
                <p style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.6, margin: "6px 0 0", padding: "12px 14px", background: T.bg.panel, borderRadius: 10, border: `0.5px solid ${T.border.muted}` }}>
                  {idea}
                </p>
              </div>

              <p style={{ fontSize: 11, color: T.text.muted, margin: "0 0 18px", fontFamily: "'JetBrains Mono', monospace" }}>
                answer these to sharpen your evaluation →
              </p>

              <div style={{ display: "flex", flexDirection: "column" as const, gap: 18 }}>
                {questions.map((q, i) => (
                  <div key={q.id}>
                    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, marginBottom: 7 }}>
                      <div style={{ flex: 1 }}>
                        <p style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.5, margin: "0 0 3px", fontWeight: 500 }}>
                          {i + 1}. {q.question}
                        </p>
                        <p style={{ fontSize: 10, color: T.text.subtle, margin: 0, fontStyle: "italic" }}>{q.why}</p>
                      </div>
                      {speechUiReady && (
                        isListening && activeVoiceField === q.id ? (
                          <button onClick={() => void stopVoiceInput()}
                            style={{ ...voiceBtn, color: "#f87171", border: "0.5px solid rgba(248,113,113,0.45)", background: "rgba(248,113,113,0.12)", padding: "5px 8px" }}>
                            stop
                          </button>
                        ) : (
                          <button onClick={() => void startVoiceInput(q.id)}
                            style={{ ...voiceBtn, color: "#7dd3fc", border: "0.5px solid rgba(56,189,248,0.45)", background: "rgba(56,189,248,0.1)", padding: "5px 8px" }}>
                            mic
                          </button>
                        )
                      )}
                    </div>
                    <textarea
                      value={answers[q.id] ?? ""}
                      onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                      placeholder="your answer..."
                      rows={2}
                      style={{
                        width: "100%", padding: "10px 13px",
                        background: T.bg.panel,
                        border: `0.5px solid ${(answers[q.id] ?? "").trim().length > 3 ? "rgba(52,211,153,0.4)" : T.border.soft}`,
                        borderRadius: 10, color: T.text.primary, fontSize: 12,
                        lineHeight: 1.6, resize: "none" as const,
                        fontFamily: "'DM Sans', sans-serif", transition: "border-color 0.2s",
                      }}
                    />
                  </div>
                ))}
              </div>

              <div style={{ display: "flex", gap: 10, marginTop: 24, alignItems: "center" }}>
                <button
                  onClick={() => runValidation(true)}
                  disabled={!allAnswered}
                  style={{
                    ...primaryBtn,
                    background: allAnswered ? "linear-gradient(135deg, #34d399, #22c55e)" : T.bg.panel,
                    color: allAnswered ? "#04120d" : T.text.subtle,
                    cursor: allAnswered ? "pointer" : "not-allowed",
                    boxShadow: allAnswered ? "0 8px 28px rgba(34,197,94,0.3)" : "none",
                  }}
                >
                  validate with context →
                </button>
                <button onClick={() => runValidation(false)} style={secondaryBtn}>skip →</button>
              </div>
            </div>
          )}

          {/* ── VALIDATING ── */}
          {phase === "validating" && <LoadingTicker active={true} />}

          {/* ── ERROR ── */}
          {error && (
            <div style={{
              padding: "12px 14px", borderRadius: 10, marginTop: 16,
              background: "rgba(248,113,113,0.11)", border: "0.5px solid rgba(248,113,113,0.35)",
              color: "#f87171", fontSize: 12, fontFamily: "'JetBrains Mono', monospace",
            }}>
              {error}
            </div>
          )}

          {/* ── DONE ── */}
          {phase === "done" && result && (
            <div style={{ display: "flex", flexDirection: "column" as const, gap: 32 }}>

              {/* Enriched pitch */}
              {result.interview && (
                <section>
                  <SectionLabel>enriched pitch</SectionLabel>
                  <div style={{ padding: "14px 16px", borderRadius: 12, background: "rgba(56,189,248,0.08)", border: "0.5px solid rgba(56,189,248,0.24)" }}>
                    <p style={{ fontSize: 13, color: T.text.primary, lineHeight: 1.65, margin: "0 0 8px", fontStyle: "italic" }}>
                      "{result.interview.enrichedIdea}"
                    </p>
                    <p style={{ fontSize: 10, color: "rgba(125,211,252,0.8)", margin: 0, fontFamily: "'JetBrains Mono', monospace" }}>
                      synthesized from your idea + {result.interview.questions.length} answers
                    </p>
                  </div>
                </section>
              )}

              {/* Original eval */}
              <section>
                <SectionLabel>original idea · baseline</SectionLabel>
                <div style={{ padding: "14px 16px", borderRadius: 12, background: T.bg.panelMuted, border: `0.5px solid ${T.border.muted}` }}>
                  <p style={{ fontSize: 13, color: T.text.secondary, lineHeight: 1.55, margin: "0 0 10px" }}>
                    {result.original.idea}
                  </p>
                  <ScoreBar score={result.original.eval.avgScore} />
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" as const, marginTop: 8 }}>
                    {result.original.eval.results.map((r, i) => (
                      <div key={i} style={{
                        fontSize: 10, padding: "2px 8px", borderRadius: 4,
                        color: PERSONA_COLOR[r.persona] ?? T.text.primary,
                        border: `0.5px solid ${r.verdict === "good" ? "rgba(52,211,153,0.25)" : "rgba(248,113,113,0.25)"}`,
                        background: r.verdict === "good" ? "rgba(52,211,153,0.06)" : "rgba(248,113,113,0.06)",
                        fontFamily: "'JetBrains Mono', monospace",
                      }}>
                        {r.persona.split(" ")[0]} {r.verdict === "good" ? "✓" : "✗"} {r.score}
                      </div>
                    ))}
                  </div>
                  {result.original.eval.topWeakness && (
                    <p style={{ fontSize: 11, color: "#f87171", margin: "10px 0 0", opacity: 0.75 }}>
                      ⚠ {result.original.eval.topWeakness}
                    </p>
                  )}
                </div>
              </section>

              {/* Score trend mini-chart */}
              {scoreHistory.length > 1 && (
                <section>
                  <SectionLabel>score trend</SectionLabel>
                  <div style={{ padding: "12px 16px", borderRadius: 12, background: T.bg.panelMuted, border: `0.5px solid ${T.border.muted}` }}>
                    <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 48 }}>
                      {scoreHistory.map((s, i) => {
                        const h = Math.round((s / 10) * 44);
                        const col = s >= 6.5 ? "#34d399" : s >= 5 ? "#fbbf24" : "#f87171";
                        const isLast = i === scoreHistory.length - 1;
                        return (
                          <div key={i} style={{ display: "flex", flexDirection: "column" as const, alignItems: "center", gap: 2, flex: 1 }}>
                            <span style={{ fontSize: 9, color: col, fontFamily: "'JetBrains Mono', monospace" }}>{s.toFixed(1)}</span>
                            <div style={{
                              width: "100%", height: h,
                              background: col, borderRadius: 3, opacity: isLast ? 1 : 0.5,
                              border: isLast ? `1px solid ${col}` : "none",
                            }} />
                            <span style={{ fontSize: 8, color: T.text.subtle, fontFamily: "'JetBrains Mono', monospace" }}>
                              {i === 0 ? "base" : `#${i}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              )}

              {/* Agent journey */}
              {result.attempts.filter((a) => !a.eval.passed).length > 0 && (
                <section>
                  <SectionLabel>
                    agent journey · {result.attempts.filter((a) => !a.eval.passed).length} iteration
                    {result.attempts.filter((a) => !a.eval.passed).length !== 1 ? "s" : ""}
                  </SectionLabel>
                  <div style={{ display: "flex", flexDirection: "column" as const, gap: 8 }}>
                    {result.attempts
                      .filter((a) => !a.eval.passed)
                      .map((a, i) => (
                        <AttemptCard
                          key={i}
                          attempt={a}
                          prevScore={i === 0 ? result.original.eval.avgScore : result.attempts.filter((x) => !x.eval.passed)[i - 1]?.eval.avgScore ?? null}
                        />
                      ))}
                  </div>
                </section>
              )}

              {/* Final verdict */}
              <section>
                <SectionLabel>final verdict</SectionLabel>
                {result.passed && result.final ? (
                  <div style={{
                    padding: "18px", borderRadius: 12,
                    border: "0.5px solid rgba(52,211,153,0.45)",
                    background: "linear-gradient(180deg, rgba(52,211,153,0.1), rgba(52,211,153,0.04))",
                  }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                      <Tag label="passed" color="#34d399" bg="rgba(52,211,153,0.1)" border="rgba(52,211,153,0.3)" />
                      <span style={{ fontSize: 11, color: T.text.subtle, fontFamily: "'JetBrains Mono', monospace" }}>
                        after {result.totalAttempts} attempt{result.totalAttempts !== 1 ? "s" : ""}
                      </span>
                      <span style={{ marginLeft: "auto" }}>
                        <ScoreDelta delta={+(result.final.eval.avgScore - result.original.eval.avgScore).toFixed(1)} />
                      </span>
                    </div>
                    <p style={{ fontSize: 14, color: T.text.primary, lineHeight: 1.65, margin: "0 0 14px", fontWeight: 500 }}>
                      {result.final.idea}
                    </p>
                    <ScoreBar score={result.final.eval.avgScore} />
                    {result.final.eval.coreStrengths?.length > 0 && (
                      <div style={{ marginTop: 14, padding: "10px 12px", borderRadius: 7, background: "rgba(52,211,153,0.05)", border: "0.5px solid rgba(52,211,153,0.1)" }}>
                        <p style={{ fontSize: 9, color: "rgba(52,211,153,0.5)", margin: "0 0 6px", fontFamily: "'JetBrains Mono', monospace", textTransform: "uppercase" as const, letterSpacing: "0.08em" }}>
                          core strengths
                        </p>
                        {result.final.eval.coreStrengths.map((s, i) => (
                          <p key={i} style={{ fontSize: 11, color: "rgba(52,211,153,0.7)", margin: "2px 0", lineHeight: 1.5 }}>✦ {s}</p>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{
                    padding: "16px 18px", borderRadius: 12,
                    border: "0.5px solid rgba(248,113,113,0.35)",
                    background: "linear-gradient(180deg, rgba(248,113,113,0.1), rgba(248,113,113,0.04))",
                  }}>
                    <p style={{ fontSize: 11, color: "#f87171", margin: "0 0 8px", fontFamily: "'JetBrains Mono', monospace" }}>
                      no passing idea found
                    </p>
                    <p style={{ fontSize: 12, color: T.text.muted, lineHeight: 1.6, margin: "0 0 12px" }}>
                      The agent ran {result.totalAttempts} iterations. Your core concept may be right — try adding more specific context about who exactly you're building for and why they can't use free tools.
                    </p>
                    {result.attempts.length > 0 && (() => {
                      const best = [...result.attempts].sort((a, b) => b.eval.avgScore - a.eval.avgScore)[0];
                      return (
                        <div style={{ padding: "10px 12px", borderRadius: 7, background: T.bg.panel, border: `0.5px solid ${T.border.soft}` }}>
                          <p style={{ fontSize: 9, color: T.text.subtle, margin: "0 0 5px", fontFamily: "'JetBrains Mono', monospace", textTransform: "uppercase" as const }}>
                            best version · score {best.eval.avgScore}
                          </p>
                          <p style={{ fontSize: 12, color: T.text.muted, lineHeight: 1.55, margin: 0 }}>{best.idea}</p>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </section>

              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" as const }}>
                <button
                  onClick={saveValidation}
                  disabled={isSaving || Boolean(savedRecordId)}
                  style={{
                    ...primaryBtn,
                    background: savedRecordId
                      ? "rgba(52,211,153,0.2)"
                      : "linear-gradient(135deg, #22c55e, #16a34a)",
                    color: savedRecordId ? "#bbf7d0" : "#03120a",
                    cursor: isSaving || Boolean(savedRecordId) ? "not-allowed" : "pointer",
                    boxShadow: savedRecordId ? "none" : "0 8px 28px rgba(34,197,94,0.35)",
                    opacity: isSaving ? 0.8 : 1,
                  }}
                >
                  {savedRecordId ? "saved" : isSaving ? "saving..." : "save"}
                </button>

                <button onClick={reset} style={secondaryBtn}>
                  ignore
                </button>

                {saveInfo && (
                  <span
                    style={{
                      fontSize: 11,
                      color: savedRecordId ? "#86efac" : "#fca5a5",
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    {saveInfo}
                  </span>
                )}

                {saveDebug && (
                  <div
                    style={{
                      width: "100%",
                      marginTop: 8,
                      padding: "8px 10px",
                      borderRadius: 8,
                      border: `0.5px solid ${T.border.soft}`,
                      background: T.bg.panel,
                      color: T.text.muted,
                      fontSize: 10,
                      lineHeight: 1.45,
                      fontFamily: "'JetBrains Mono', monospace",
                      wordBreak: "break-word",
                    }}
                  >
                    {saveDebug}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h2 style={{
      fontSize: 10, color: T.text.subtle, marginBottom: 10, fontWeight: 600,
      letterSpacing: "0.1em", textTransform: "uppercase" as const,
      fontFamily: "'JetBrains Mono', monospace",
    }}>
      {children}
    </h2>
  );
}