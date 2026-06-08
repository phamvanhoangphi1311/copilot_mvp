/**
 * overlayConfig.ts
 *
 * Role-based color system optimized for surgical environment
 * with medical-grade clinical colors for maximum visibility.
 *
 * Color Semantics:
 *   TARGET  = green       — suture target, surgical objective
 *   AVOID   = red        — critical structure, high risk
 *   CAUTION = amber      — be aware, adjacent structures
 *   TOOL    = blue       — instruments, tools
 */

// ── Boundary line ─────────────────────────────────────────────────────────
export const boundaryLine = {
  lineWidth: 1.8,
  autoScaleDivisor: 800,
  minWidth: 1.5,
  style: "solid" as "solid" | "dashed",
  dashLength: 14,
  gapLength: 6,
  opacity: 0.9,
};

// ── Boundary fill ─────────────────────────────────────────────────────────
export const boundaryFill = { opacity: 0.08 };

// ── Glow config per role ──────────────────────────────────────────────────
export const glowProfiles: Record<string, {
  passes: number; maxBlur: number; opacity: number; extraWidth: number;
  innerBlur: number; innerOpacity: number; innerExtra: number;
}> = {
  target: {
    passes: 3, maxBlur: 20, opacity: 0.4, extraWidth: 8,
    innerBlur: 6, innerOpacity: 0.85, innerExtra: 3,
  },
  avoid: {
    passes: 3, maxBlur: 24, opacity: 0.5, extraWidth: 10,
    innerBlur: 8, innerOpacity: 0.9, innerExtra: 4,
  },
  caution: {
    passes: 2, maxBlur: 16, opacity: 0.35, extraWidth: 6,
    innerBlur: 5, innerOpacity: 0.75, innerExtra: 2,
  },
  tool: {
    passes: 2, maxBlur: 12, opacity: 0.25, extraWidth: 5,
    innerBlur: 4, innerOpacity: 0.6, innerExtra: 2,
  },
};

// ── Label badge ───────────────────────────────────────────────────────────
export const overlayLabel = {
  fontSize: 0,
  autoScaleDivisor: 145,
  minFontSize: 11,
  paddingX: 10,
  paddingY: 5,
  borderRadius: 6,
  backgroundOpacity: 0.88,
  borderWidth: 1.5,
  showAccent: true,
  accentWidth: 3,
};

// ── ROLE CLASSIFICATION ───────────────────────────────────────────────────
export const TARGET_LABELS = new Set<string>(["Aortic root"]);
export const AVOID_LABELS = new Set<string>(["Auricles", "Right atrium"]);
export const CAUTION_LABELS = new Set<string>(["Epicardial fat on aortic"]);
export const TOOL_LABELS = new Set<string>(["Grasper", "Needle holders"]);

// Legacy exports (used by ZoneFactory)
export const DANGER_LABELS = AVOID_LABELS;
export const SAFE_LABELS = TOOL_LABELS;
export const OTHER_LABELS = CAUTION_LABELS;
export const IGNORED_LABELS = new Set<string>([
  "Epicardial adipose tissue", "Pericardium", "Phrenic nerve",
]);

// ── Segmentation mask ─────────────────────────────────────────────────────
export const segmentationMask = { opacity: 0.14 };

// ── Annotation line ──────────────────────────────────────────────────────
export const annotationLine = {
  lineWidth: 1.8, autoScaleDivisor: 400, minWidth: 1.5,
  style: "dashed" as "solid" | "dashed",
  dashLength: 16, gapLength: 8, opacity: 0.85, showLabel: true,
  area: { bands: 4, outerColor: "#f59e0b", width: 400, opacity: 0.08 },
};

// ── MEDICAL-GRADE CLINICAL COLORS ────────────────────────────────────────
/**
 * Medical-Grade Clinical Color Palette
 * 
 * Optimized for surgical environment:
 * - High contrast against cardiac tissue (warm pinks/reds)
 * - Clear semantic meaning (green=safe, red=danger, amber=caution)
 * - Visible under various lighting conditions
 * - WCAG AA compliant contrast ratios
 */
export const KNOWN_COLORS: Record<string, string> = {
  // Target zones - Green (surgical objective)
  "Aortic root": "#22c55e",
  
  // Avoid zones - Red (high risk, critical structures)
  "Auricles": "#ef4444",
  "Right atrium": "#dc2626",
  
  // Caution zones - Amber (adjacent structures)
  "Epicardial fat on aortic": "#f59e0b",
  
  // Tool zones - Blue (instruments)
  "Grasper": "#3b82f6",
  "Needle holders": "#2563eb",
};

export const DISPLAY_NAMES: Record<string, string> = {
  "Auricles": "Right atrium",
};

export function getDisplayName(label: string): string {
  return DISPLAY_NAMES[label] ?? label;
}

/** Fallback palette - clinical blues */
export const EXTRA_COLORS: string[] = [
  "#06b6d4",  // Cyan
  "#8b5cf6",  // Violet
  "#3b82f6",  // Blue
  "#6366f1",  // Indigo
];

// ── Role → color mapping ─────────────────────────────────────────────────
/**
 * Medical-Grade Role Colors
 * 
 * Design rationale:
 * - TARGET: Emerald green (#22c55e) - clear, positive surgical indicator
 * - AVOID:  Red (#ef4444) - unmistakable danger signal
 * - CAUTION: Amber (#f59e0b) - visible but not alarming
 * - TOOL:   Blue (#3b82f6) - professional, secondary importance
 */
export const ROLE_COLORS: Record<string, string> = {
  target: "#22c55e",   // Emerald green - surgical target
  avoid:  "#ef4444",   // Clear red - critical danger
  caution: "#f59e0b",  // Amber - caution/awareness
  tool:    "#3b82f6",  // Blue - instrument/tool
  unknown: "#6b7280",  // Gray - undefined
};

export const CLASSIFICATION_GLOW = ROLE_COLORS;

export function getRole(label: string): string {
  if (TARGET_LABELS.has(label)) return "target";
  if (AVOID_LABELS.has(label)) return "avoid";
  if (CAUTION_LABELS.has(label)) return "caution";
  if (TOOL_LABELS.has(label)) return "tool";
  return "unknown";
}
