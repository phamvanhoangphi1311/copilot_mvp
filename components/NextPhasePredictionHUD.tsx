"use client";

import { useEffect, useMemo, useState } from "react";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PhaseInfo {
  name: string;
  shortName?: string;
  confidence: number; // 0–100
  estimatedDuration?: string;
  instruments: string[];
  riskLevel?: "standard" | "elevated" | "high" | "critical";
  notes?: string;
}

export interface PhaseTransition {
  transitionTime: number;
  currentPhase?: { name: string };
  nextPhase: PhaseInfo;
  showAtOffset?: number;
  displayDuration?: number;
}

export interface NextPhasePredictionHUDProps {
  /** Current video time in seconds (e.g. frameIndex / fps) */
  currentTime: number;
  transitions: PhaseTransition[];
}

// ─── Transition data ──────────────────────────────────────────────────────────
// Global timeline (ConsistencyFramePlayer):
//   VID1:     6773 frames @ 10fps → 677.3s  (frames 0–6772)
//   VID2 P1:  2373 frames @ 21fps → 113.0s  (frames 6773–9145, starts at 677.3s)
//   VID2 P2:  4977 frames @ 21fps → 237.0s  (frames 9146+, starts at 790.3s)
//
// Phase 1→2: user gave show-start = frame 4102 (global, in VID1 @ 10fps)
//   global time at frame 4102 = 4102/10 = 410.2s  → transitionTime = 410.2 + 15 = 425.2s
//
// Phase 2→3: user gave transition frame = 8750 (global, in VID2 P1 @ 21fps)
//   local frame = 8750 - 6773 = 1977  → global time = 677.3 + 1977/21 ≈ 771.4s


export const TRANSITION_PHASE1_TO_PHASE2: PhaseTransition = {
  transitionTime: 4102 / 10 + 15,
  showAtOffset: 15,
  displayDuration: 8,
  currentPhase: { name: "Pericardial Exposure" },
  nextPhase: {
    name: "Cardioplegia Setup & Cross-Clamping",
    shortName: "Phase 2",
    confidence: 89,
    estimatedDuration: "~6 min",
    riskLevel: "high",
    instruments: [
      "Long forceps",
      "Needle holder",
      "Surgical pledget",
      "Left suction tube",
      "Cardioplegia cannula",
      "Snare tubing",
      "Chitwood aortic cross-clamp",
      "Suction cannula",
    ],
  },
};

export const TRANSITION_PHASE2_TO_PHASE3: PhaseTransition = {
  transitionTime: 677.3 + (8750 - 6773) / 21 + 5,
  showAtOffset: 15,
  displayDuration: 8,
  currentPhase: { name: "Cardioplegia Setup & Cross-Clamping" },
  nextPhase: {
    name: "Left Atriotomy & Left Atrial Exposure",
    shortName: "Phase 3",
    confidence: 91,
    estimatedDuration: "~3 min",
    riskLevel: "elevated",
    notes: "Transition to left atrial exposure — monitor hemostasis.",
    instruments: [
      "Electrocautery",
      "Suction cannula",
      "Surgical scissors",
      "Left suction tube",
      "Left atrial retractor",
    ],
  },
};

/** Drop-in array containing both transitions — pass directly to the HUD */
export const ALL_TRANSITIONS: PhaseTransition[] = [
  TRANSITION_PHASE1_TO_PHASE2,
  TRANSITION_PHASE2_TO_PHASE3,
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtS(s: number): string {
  const rounded = Math.max(0, Math.round(s));
  if (rounded >= 60) {
    return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}s`;
  }
  return `${rounded}s`;
}

function getActiveWindow(ct: number, transitions: PhaseTransition[]) {
  for (const t of transitions) {
    const offset = t.showAtOffset ?? 15;
    const dur = t.displayDuration ?? 8;
    const start = t.transitionTime - offset;
    const end = start + dur;
    if (ct >= start && ct < end) {
      return { transition: t, elapsed: ct - start, dur };
    }
  }
  return null;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function NextPhasePredictionHUD({
  currentTime,
  transitions,
}: NextPhasePredictionHUDProps) {
  const active = getActiveWindow(currentTime, transitions);

  // Sample from normal distribution once per transition window (stable across re-renders)
  const predKey = active?.transition.transitionTime ?? 0;
  const pred = useMemo(() => {
    const gauss = (mean: number, std: number) => {
      const u = Math.max(1e-9, Math.random());
      const v = Math.random();
      return mean + std * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };
    const eta = Math.max(20, Math.round(gauss(60, 10)));
    const half = Math.max(6, Math.round(gauss(12, 3)));
    const conf = Math.min(99, Math.max(78, Math.round(gauss(90, 3))));
    return { eta, piLow: Math.max(5, eta - half), piHigh: eta + half, conf };
  }, [predKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ETA + Conf jump every 100ms — simulates live prediction sampling
  const [displayedEta, setDisplayedEta] = useState(pred?.eta ?? 60);
  const [displayedConf, setDisplayedConf] = useState(pred?.conf ?? 90);
  useEffect(() => {
    if (!pred) return;
    const id = setInterval(() => {
      const etaNoise = Math.round((Math.random() - 0.5) * 22);
      setDisplayedEta(Math.max(10, Math.min(180, pred.eta + etaNoise)));
      const confNoise = Math.round((Math.random() - 0.5) * 8);
      setDisplayedConf(Math.max(78, Math.min(99, pred.conf + confNoise)));
    }, 100);
    return () => clearInterval(id);
  }, [pred?.eta]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!active) return null;

  const { transition, elapsed, dur } = active;
  const phase = transition.nextPhase;

  // ── Timing thresholds ──
  // Analyzing animation = 2s → T starts counting from (showAtOffset - 2) down to 0
  const SCAN_END = 2.0;
  const REVEAL = 1.75;

  const isScanning = elapsed < SCAN_END;
  const isRevealing = elapsed >= REVEAL;

  // Confidence bar fill: 0 → confidence% over 0.9s after reveal
  const confRevealProgress = isRevealing
    ? Math.min(1, (elapsed - REVEAL) / 0.9)
    : 0;

  // T = (dur - SCAN_END) - floor(elapsed - SCAN_END)
  // e.g. dur=8, SCAN_END=2 → T starts at 6 after scan, steps 5-4-3-2-1-0

  const confColor =
    displayedConf >= 80 ? "#6EE7B7"
    : displayedConf >= 60 ? "#FDE68A"
    : "#FCA5A5";

  const confGradient =
    displayedConf >= 80
      ? "linear-gradient(90deg, #065f46, #34D399)"
      : displayedConf >= 60
        ? "linear-gradient(90deg, #78350f, #FCD34D)"
        : "linear-gradient(90deg, #7f1d1d, #F87171)";

  const panelBase: React.CSSProperties = {
    background: "rgba(1,8,18,0.94)",
    border: "1px solid rgba(0,210,190,0.38)",
    borderRadius: 4,
    filter: "drop-shadow(0 4px 20px rgba(0,140,130,0.22)) drop-shadow(0 0 2px rgba(0,0,0,0.9))",
  };

  const visibleInstruments = phase.instruments.slice(0, 4);
  const extraCount = phase.instruments.length - visibleInstruments.length;
  const instrVisible = (i: number) => elapsed >= REVEAL + i * 0.13;

  return (
    <>
      <style>{`
        @keyframes npp-scan {
          0%   { top: 0%;   opacity: 0.85; }
          90%  { top: 96%;  opacity: 0.1;  }
          100% { top: 100%; opacity: 0;    }
        }
        @keyframes npp-dot {
          0%, 100% { opacity: 1;    transform: scale(1);    }
          50%      { opacity: 0.28; transform: scale(0.68); }
        }
        @keyframes npp-blink {
          0%, 32%  { opacity: 1;   }
          33%, 65% { opacity: 0.1; }
          66%, 100%{ opacity: 1;   }
        }
        @keyframes npp-countdown {
          0%, 45% { opacity: 1;    }
          55%, 95%{ opacity: 0.32; }
          100%    { opacity: 1;    }
        }
        @keyframes npp-tick {
          0%   { transform: scale(1.4); opacity: 0.3; }
          100% { transform: scale(1);   opacity: 1;   }
        }
        @keyframes npp-reveal {
          from { clip-path: inset(0 0 100% 0); }
          to   { clip-path: inset(0 0 0% 0);   }
        }
        @keyframes npp-collapse {
          from { clip-path: inset(0 0 0% 0);   }
          to   { clip-path: inset(0 0 100% 0); }
        }
        @keyframes npp-fadein {
          from { opacity: 0; transform: translateY(-3px); }
          to   { opacity: 1; transform: translateY(0);    }
        }
        @keyframes npp-ecg {
          0%   { stroke-dashoffset: 200; }
          100% { stroke-dashoffset: 0;   }
        }
        @keyframes npp-confidence-pulse {
          0%, 100% { opacity: 1;    text-shadow: 0 0 8px rgba(110,231,183,0.55); }
          50%      { opacity: 0.48; text-shadow: 0 0 2px rgba(110,231,183,0.22); }
        }
      `}</style>

      {/* ── SINGLE CENTERED PANEL ── */}
      <div
        className="pointer-events-none absolute left-1/2 top-3 z-40"
        style={{
          ...panelBase,
          width: "min(66%, 642px)",
          minWidth: 600,
          transform: "translateX(-50%)",
          animation: `npp-reveal 0.5s ease-out both, npp-collapse 0.5s ${dur - 0.5}s ease-in forwards`,
          boxShadow: "0 8px 40px rgba(0,140,130,0.2), 0 0 0 1px rgba(0,210,190,0.22)",
        }}
      >
        {/* corner brackets */}
        {[["left-0 top-0 border-l-2 border-t-2",""],["right-0 top-0 border-r-2 border-t-2",""],
          ["left-0 bottom-0 border-l-2 border-b-2",""],["right-0 bottom-0 border-r-2 border-b-2",""]
        ].map(([cls], i) => (
          <div key={i} className={`absolute h-3 w-3 ${cls}`} style={{ borderColor: "rgba(0,210,190,0.7)" }} />
        ))}

        {/* scan line during analyzing */}
        {isScanning && (
          <div className="pointer-events-none absolute inset-x-0" style={{
            height: 1,
            background: "linear-gradient(90deg, transparent 0%, rgba(0,210,190,0.8) 50%, transparent 100%)",
            animation: "npp-scan 0.82s linear infinite",
            boxShadow: "0 0 10px rgba(0,210,190,0.45)",
          }} />
        )}

        {/* ── HEADER ── */}
        <div className="flex items-center justify-between border-b px-3 py-1.5" style={{ borderColor: "rgba(0,210,190,0.14)" }}>
          <div className="flex items-center gap-2">
            {/* pulsing indicator */}
            <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
              <span className="absolute inline-flex h-full w-full rounded-full"
                style={{ background: isScanning ? "rgba(252,211,77,0.25)" : "rgba(0,210,190,0.2)", animation: "npp-dot 1.2s ease-in-out infinite" }} />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full"
                style={{ background: isScanning ? "#FCD34D" : "#00D4BE", boxShadow: isScanning ? "0 0 5px #FCD34D" : "0 0 5px #00D4BE" }} />
            </span>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
              style={{ color: isScanning ? "rgba(252,211,77,0.6)" : "rgba(0,210,190,0.65)", flexShrink: 0 }}>
              <path d="M5 12h14M12 5l7 7-7 7"/>
            </svg>
            <span className="font-mono text-[9.5px] font-bold uppercase tracking-[0.18em]"
              style={{ color: isScanning ? "rgba(252,211,77,0.82)" : "rgba(0,210,190,0.9)" }}>
              {isScanning ? "Analyzing surgical context" : "Phase prediction"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {/* current phase — right side of header */}
            {!isScanning && transition.currentPhase && (
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[9px] font-bold uppercase tracking-[0.1em]" style={{ color: "rgba(0,210,190,0.72)" }}>
                  Current phase
                </span>
                <span className="text-[10.5px] font-semibold" style={{ color: "rgba(210,245,238,0.88)" }}>
                  {transition.currentPhase.name}
                </span>
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                  style={{ color: "rgba(0,210,190,0.45)", flexShrink: 0 }}>
                  <path d="M5 12h14M12 5l7 7-7 7"/>
                </svg>
              </div>
            )}
            {/* mini ECG decoration when scanning */}
            {isScanning && (
              <svg width="36" height="12" viewBox="0 0 36 12" fill="none" style={{ opacity: 0.45 }}>
                <polyline points="0,6 6,6 8,1 10,11 12,6 18,6 20,3 22,9 24,6 30,6 32,4 34,8 36,6"
                  stroke="#FCD34D" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"
                  style={{ strokeDasharray: 200, animation: "npp-ecg 1.2s linear infinite" }} />
              </svg>
            )}
            {isScanning && (
              <span className="font-mono text-[9px]" style={{ color: "rgba(252,211,77,0.3)" }}>· · ·</span>
            )}
          </div>
        </div>

        {/* ── BODY: two columns ── */}
        {/* ── BODY: left=phases+instruments  right=ETA/PI/Conf ── */}
        <div className="grid grid-cols-[1fr_1px_226px] items-stretch">

          {/* ── LEFT ── */}
          <div className="px-3 py-1.5">
            {isRevealing ? (
              <div className="flex h-full flex-col gap-2" style={{ animation: "npp-reveal 0.35s ease-out both" }}>

                {/* TOP: phase badge + next phase title */}
                <div className="flex items-start gap-2.5">
                  {phase.shortName && (
                    <span className="mt-0.5 shrink-0 rounded px-2.5 py-0.5 font-mono text-[8.5px] font-bold uppercase tracking-[0.1em]"
                      style={{ background: "rgba(0,210,190,0.12)", color: "rgba(0,245,220,0.95)", border: "1px solid rgba(0,210,190,0.28)" }}>
                      {phase.shortName}
                    </span>
                  )}
                  <div className="max-w-[340px] text-[16px] font-bold leading-[1.2]" style={{ color: "#F2FFFC" }}>
                    {phase.name}
                  </div>
                </div>

                {/* BOTTOM: instruments */}
                <div style={{ transform: "translateY(2px)" }}>
                  <div className="mb-1 flex items-center gap-1.5">
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                      style={{ color: "rgba(0,210,190,0.78)", flexShrink: 0 }}>
                      <path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>
                    </svg>
                    <span className="font-mono text-[8.5px] font-bold uppercase tracking-[0.12em]" style={{ color: "rgba(0,225,205,0.86)" }}>Instruments</span>
                    {extraCount > 0 && <span className="ml-1 font-mono text-[8px] font-bold" style={{ color: "rgba(0,210,190,0.52)" }}>+{extraCount}</span>}
                  </div>
                  <div className="flex flex-nowrap gap-1.5 overflow-hidden">
                    {visibleInstruments.map((instr, i) => (
                      <span key={instr} className="shrink-0 rounded px-2 py-1 text-[10px] font-medium leading-none"
                        style={{
                          opacity: instrVisible(i) ? 1 : 0,
                          transition: "opacity 0.18s ease-out",
                          border: "1px solid rgba(0,210,190,0.28)",
                          background: "rgba(0,210,190,0.07)",
                          color: "rgba(195,238,232,0.92)",
                        }}>
                        {instr}
                      </span>
                    ))}
                  </div>
                </div>

              </div>
            ) : (
              <div className="flex items-center gap-1 py-0.5">
                {[0,1,2].map(i => (
                  <span key={i} className="font-mono text-[10px]"
                    style={{ color: "rgba(0,210,190,0.42)", animation: `npp-blink 1.1s ${i*0.22}s ease-in-out infinite` }}>·</span>
                ))}
                <span className="ml-1 font-mono text-[7px] uppercase tracking-[0.13em]"
                  style={{ color: "rgba(0,210,190,0.3)", animation: "npp-blink 2.2s ease-in-out infinite" }}>Analyzing</span>
              </div>
            )}
          </div>

          {/* vertical divider */}
          <div style={{ background: "rgba(0,210,190,0.11)" }} />

          {/* ── RIGHT: ETA / PI / Conf ── */}
          <div className="flex flex-col px-2 py-1.5">
            {isRevealing ? (
              <div className="flex h-full flex-col justify-center gap-1.5" style={{ animation: "npp-reveal 0.4s 0.1s ease-out both" }}>
                {/* ETA */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
                      style={{ color: "rgba(0,210,190,0.78)", flexShrink: 0 }}>
                      <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
                    </svg>
                    <span className="font-mono text-[8.5px] font-bold uppercase leading-[1.05] tracking-[0.12em]" style={{ color: "rgba(0,225,205,0.86)" }}>
                      <span className="block">Estimated</span>
                      <span className="block whitespace-nowrap">Time of Arrival</span>
                    </span>
                  </div>
                  <div className="min-w-[82px] text-right font-mono text-[28px] font-bold tabular-nums leading-none"
                    style={{ color: "#00D4BE", textShadow: "0 0 18px rgba(0,212,190,0.6)" }}>
                    {fmtS(displayedEta)}
                  </div>
                </div>
                <div className="h-px" style={{ background: "rgba(0,210,190,0.09)" }} />
                {/* Prediction Interval + Confidence */}
                <div className="grid grid-cols-[1fr_84px] items-start gap-2">
                  <div className="min-w-0 text-left">
                    <div className="mb-0.5 whitespace-nowrap font-mono text-[7.5px] font-bold uppercase tracking-[0.06em]" style={{ color: "rgba(175,235,225,0.78)" }}>Prediction Interval</div>
                    <div className="whitespace-nowrap font-mono text-[12.5px] font-semibold tabular-nums" style={{ color: "rgba(222,252,247,0.94)" }}>
                      {fmtS(Math.max(5, displayedEta - ((pred?.piHigh ?? 72) - (pred?.eta ?? 60))))} - {fmtS(displayedEta + ((pred?.piHigh ?? 72) - (pred?.eta ?? 60)))}
                    </div>
                  </div>
                  <div className="min-w-[84px] justify-self-end text-right">
                    <div className="mb-0.5 whitespace-nowrap font-mono text-[7.5px] font-bold uppercase tracking-[0.06em]" style={{ color: "rgba(175,235,225,0.78)" }}>Confidence</div>
                    <div className="ml-auto flex w-[84px] items-center justify-end gap-1.5">
                      <div className="relative h-[3px] w-[44px] overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,0.06)" }}>
                        <div className="h-full rounded-full" style={{
                          width: `${displayedConf * confRevealProgress}%`,
                          background: confGradient,
                          transition: "width 0.22s ease-out",
                        }} />
                      </div>
                      <span className="w-[31px] text-right font-mono text-[12.5px] font-bold tabular-nums"
                        style={{ color: confColor, animation: "npp-confidence-pulse 0.75s ease-in-out infinite" }}>
                        {displayedConf}%
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center gap-1 py-1">
                {[0,1,2].map(i => (
                  <span key={i} className="font-mono text-[10px]"
                    style={{ color: "rgba(0,210,190,0.38)", animation: `npp-blink 1.1s ${i*0.22+0.1}s ease-in-out infinite` }}>·</span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* bottom glow accent */}
        <div className="h-px w-full" style={{ background: "linear-gradient(90deg, transparent, rgba(0,210,190,0.45) 50%, transparent)" }} />
      </div>
    </>
  );
}