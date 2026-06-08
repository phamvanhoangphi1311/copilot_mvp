/**
 * overlayConfig.ts
 *
 * Central configuration for all canvas overlay rendering:
 *   - Boundary (polygon) overlay
 *   - Segmentation (RLE mask) overlay
 *
 * Medical-Grade Color System:
 *   - High visibility under all lighting conditions
 *   - Clear semantic meaning (safe/caution/danger)
 *   - Accessible contrast ratios
 */

// ── Boundary line ─────────────────────────────────────────────────────────────

export const boundaryLine = {
  /**
   * Fixed stroke width in pixels.
   * Set to 0 to auto-scale with canvas resolution using `autoScaleDivisor`.
   */
  lineWidth: 0,

  /**
   * Used when lineWidth === 0:
   *   computedWidth = max(minWidth, round(canvasWidth / autoScaleDivisor))
   */
  autoScaleDivisor: 760,

  /** Minimum stroke width when auto-scaling (px). */
  minWidth: 2,

  /** Stroke style: "solid" or "dashed". */
  style: "dashed" as "solid" | "dashed",

  /** Length of each dash in pixels (only used when style === "dashed"). */
  dashLength: 6,

  /** Length of each gap in pixels (only used when style === "dashed"). */
  gapLength: 8,

  /** Stroke opacity (0-1). Applied on top of the per-label colour. */
  opacity: 0.95,
};

// ── Boundary fill ─────────────────────────────────────────────────────────────

export const boundaryFill = {
  /** Semi-transparent fill opacity for the polygon interior (0-1). */
  opacity: 0.12,
};

// ── Label badge (shared by boundary and segmentation overlays) ────────────────

export const overlayLabel = {
  /**
   * Fixed font size in pixels.
   * Set to 0 to auto-scale: fontSize = max(minFontSize, round(canvasWidth / autoScaleDivisor))
   */
  fontSize: 0,

  /** Divisor for auto-scaling font size. */
  autoScaleDivisor: 110,

  /** Minimum font size when auto-scaling (px). */
  minFontSize: 14,

  /** Horizontal inner padding of the badge (px). */
  paddingX: 8,

  /** Vertical inner padding of the badge (px). */
  paddingY: 5,

  /** Corner radius of the badge rectangle (px). */
  borderRadius: 6,

  /** Opacity of the badge background. */
  backgroundOpacity: 0.85,

  /** Width of the coloured border drawn around the badge (px). */
  borderWidth: 1.5,
};

// ── labels ──────────────────────────────────────────────────────────────

export const DANGER_LABELS = new Set<string>([
  "Phrenic nerve",
  "Aortic root",
  "Auricles",
  "MV anterior annulus",
  "MV posterior annulus"
]);
export const SAFE_LABELS = new Set<string>([
  "Pericardium",
  "Grasper",
  "Needle holders",
  "Anterior MV (A1)",
  "Anterior MV (A2)"
]);
export const TOOL_LABELS = new Set<string>([
  "Grasper",
  "Needle holders",
]);
export const OTHER_LABELS = new Set<string>([
  "Epicardial adipose tissue",
  "Epicardial fat on aortic"
]);
export const IGNORED_LABELS = new Set<string>([
  // "Instrument 0",
  // "Instrument 1",
  // "Retractor",
  // "Artificial Chordae",
  // "MV annuloplasty suture"
]);

// ── Segmentation mask ─────────────────────────────────────────────────────────

export const segmentationMask = {
  /** Fill opacity applied to all RLE mask pixels (0-1). */
  opacity: 0.25,
};

// ── Annotation line (open polyline, e.g. Centerline) ─────────────────────────

export const annotationLine = {
  /**
   * Fixed stroke width in pixels.
   * Set to 0 to auto-scale: computedWidth = max(minWidth, round(canvasWidth / autoScaleDivisor))
   */
  lineWidth: 3,

  /** Divisor for auto-scaling line width. */
  autoScaleDivisor: 320,

  /** Minimum stroke width when auto-scaling (px). */
  minWidth: 3,

  /** Stroke style: "solid" or "dashed". */
  style: "dashed" as "solid" | "dashed",

  /** Length of each dash in pixels (only used when style === "dashed"). */
  dashLength: 9,

  /** Length of each gap in pixels (only used when style === "dashed"). */
  gapLength: 7,

  /** Stroke opacity (0-1). */
  opacity: 1,

  /** Whether to draw a label badge at the line midpoint. */
  showLabel: true,

  /** Gradient area rendered around the line, similar to safe-zone area bands. */
  area: {
    /** Number of concentric band passes (0 = disabled). */
    bands: 4,
    /** Outer edge color (CSS hex) - Clinical amber for caution zone. */
    outerColor: "#f59e0b",
    /** Total band thickness in pixels (outer edge width). */
    width: 420,
    /** Peak opacity of the innermost band. */
    opacity: 0.16,
  },
};

// ── Label colour maps (Medical-Grade Clinical Colors) ─────────────────────────

/**
 * Medical-Grade Clinical Color Palette
 * 
 * Design principles:
 * - High contrast for visibility in surgical environment
 * - Clear semantic meaning (green=safe, amber=caution, red=danger)
 * - Distinguishable under various lighting conditions
 * - WCAG AA compliant contrast ratios
 */
export const KNOWN_COLORS: Record<string, string> = {
  // High Risk / Danger zones (Red spectrum)
  "Phrenic nerve": "#dc2626",           // Clear red - high risk
  "Aortic root": "#ef4444",             // Bright red - danger
  "Auricles": "#f87171",                // Light red - caution
  
  // Safe / Target zones (Green spectrum)
  "Pericardium": "#22c55e",             // Clear green - safe
  "Grasper": "#16a34a",                // Darker green - tool
  "Needle holders": "#15803d",          // Dark green - instrument
  "Anterior MV (A1)": "#059669",       // Teal green - target
  "Anterior MV (A2)": "#047857",       // Darker teal - target
  
  // Mitral Valve regions
  "MV anterior annulus": "#10b981",    // Emerald - boundary
  "MV posterior annulus": "#059669",    // Teal - boundary
  "Native Chordae": "#34d399",         // Light emerald - structure
  "Posterior MV (P1)": "#06b6d4",      // Cyan - zone
  "Posterior MV (P2)": "#0891b2",      // Darker cyan - zone
  "Posterior MV (P3)": "#0e7490",      // Dark cyan - zone
  "Posterior Papillary Muscle MV": "#0284c7",  // Blue - structure
  
  // Adipose / Caution zones (Amber spectrum)
  "Epicardial adipose tissue": "#f59e0b",     // Amber - caution
  "Epicardial fat on aortic": "#d97706",       // Dark amber - caution
  
  // Procedural lines
  "Incision line": "#22c55e",         // Green - safe procedure
  "Centerline": "#10b981",             // Teal - reference
};

/** Fallback palette for unknown labels (clinical blues and grays). */
export const EXTRA_COLORS: string[] = [
  "#3b82f6",   // Blue - unknown zone
  "#6366f1",   // Indigo - secondary
  "#8b5cf6",   // Violet - tertiary
  "#a855f7",   // Purple - accent
];
