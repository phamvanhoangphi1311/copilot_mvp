"use client";

import { useMemo, useState } from "react";
import type { AppTab } from "@/components/TaskBar";
import ImageGalleryTab from "@/components/ImageGalleryTab";
import Feature2Tab from "@/components/Feature2Tab";
import Feature3VideoTab from "@/components/Feature3VideoTab";
import VideoPlayerTab from "@/components/VideoPlayerTab";
import type { BoundaryRecord } from "@/lib/boundaryOverlay";
import type { FeatureConfig, FeatureId } from "@/lib/features";
import type { SegmentationTag } from "@/lib/segmentationOverlay";

// ─── Types ────────────────────────────────────────────────────────────────────

type GuidanceMode = "voice" | "text" | "both";
type RiskSensitivity = "standard" | "high";
type TargetIconStyle = "reticle" | "crosshair" | "pulse";
type TargetAssistOption =
  | "target-lock"
  | "confidence-halo"
  | "approach-vector"
  | "distance-cue"
  | "label-anchor"
  | "low-light-boost";

interface NamedZone {
  id: string;
  name: string;
  color: string;
}

interface PhaseConfig {
  guidanceMode: GuidanceMode;
  showOverlay: boolean;
  showFullLabels: boolean;
  showToolZones: boolean;
  riskSensitivity: RiskSensitivity;
  overlayColors: NamedZone[];
  targetIconStyle: TargetIconStyle;
  targetAssistOptions: TargetAssistOption[];
}

interface PhaseItem {
  id: string;
  name: string;
  presetId: string;
  config: PhaseConfig;
  isCustom: boolean;
}

// ─── Props interface ──────────────────────────────────────────────────────────

interface AICopilotLayoutProps {
  features: FeatureConfig[];
  initialMasks: Array<{ image: string; tags: SegmentationTag[] }>;
  initialPoints: BoundaryRecord[];
}

// ─── Medical Design System ─────────────────────────────────────────────────────

const M = {
  // Background
  bg: "#ffffff",
  bgSecondary: "#f8fafc",
  bgTertiary: "#f1f5f9",
  
  // Text
  text: "#111827",
  textSecondary: "#374151",
  textMuted: "#6b7280",
  textDisabled: "#9ca3af",
  
  // Primary - Medical Blue
  primary: "#2563eb",
  primaryLight: "#dbeafe",
  primaryDark: "#1d4ed8",
  
  // Semantic Colors
  success: "#059669",
  successLight: "#d1fae5",
  successText: "#065f46",
  
  warning: "#d97706",
  warningLight: "#fef3c7",
  warningText: "#92400e",
  
  danger: "#dc2626",
  dangerLight: "#fee2e2",
  dangerText: "#991b1b",
  
  info: "#0891b2",
  infoLight: "#cffafe",
  infoText: "#0e7490",
  
  // Borders
  border: "#e5e7eb",
  borderLight: "#f3f4f6",
  
  // Zone Colors - Clinical
  safe: "#22c55e",
  caution: "#eab308",
  dangerZone: "#ef4444",
};

const DEFAULT_PHASE_CONFIG: PhaseConfig = {
  guidanceMode: "both",
  showOverlay: true,
  showFullLabels: false,
  showToolZones: false,
  riskSensitivity: "standard",
  overlayColors: [
    { id: "z1", name: "Target", color: M.safe },
    { id: "z2", name: "Avoid", color: M.caution },
    { id: "z3", name: "Danger", color: M.dangerZone },
  ],
  targetIconStyle: "reticle",
  targetAssistOptions: ["target-lock", "confidence-halo", "label-anchor"],
};

// ─── Presets - Medical Naming ──────────────────────────────────────────────────

const PRESETS: Record<string, { label: string; description: string; config: PhaseConfig }> = {
  standard: {
    label: "Standard Procedure",
    description: "Default settings for routine surgery",
    config: {
      ...DEFAULT_PHASE_CONFIG,
      overlayColors: [
        { id: "z1", name: "Target", color: M.safe },
        { id: "z2", name: "Avoid", color: M.caution },
        { id: "z3", name: "Danger", color: M.dangerZone },
      ],
    },
  },
  highVisibility: {
    label: "High Visibility",
    description: "Enhanced contrast for difficult viewing conditions",
    config: {
      ...DEFAULT_PHASE_CONFIG,
      overlayColors: [
        { id: "z1", name: "Target", color: "#16a34a" },
        { id: "z2", name: "Avoid", color: "#ca8a04" },
        { id: "z3", name: "Danger", color: "#dc2626" },
      ],
      targetIconStyle: "crosshair",
    },
  },
  lowLight: {
    label: "Low Light",
    description: "Optimized for dimmed operating room conditions",
    config: {
      ...DEFAULT_PHASE_CONFIG,
      overlayColors: [
        { id: "z1", name: "Target", color: "#4ade80" },
        { id: "z2", name: "Avoid", color: "#fbbf24" },
        { id: "z3", name: "Danger", color: "#f87171" },
      ],
      targetIconStyle: "pulse",
    },
  },
  training: {
    label: "Training Mode",
    description: "Full annotations for educational purposes",
    config: {
      ...DEFAULT_PHASE_CONFIG,
      guidanceMode: "text",
      showFullLabels: true,
      overlayColors: [
        { id: "z1", name: "Target", color: "#3b82f6" },
        { id: "z2", name: "Avoid", color: "#f59e0b" },
        { id: "z3", name: "Danger", color: "#ef4444" },
      ],
      targetAssistOptions: ["target-lock", "confidence-halo", "label-anchor", "approach-vector", "distance-cue"],
      targetIconStyle: "pulse",
    },
  },
};

const PRESET_KEYS = Object.keys(PRESETS);

const GUIDANCE_OPTIONS: Array<{ id: GuidanceMode; label: string; description: string; icon: React.ReactNode }> = [
  { 
    id: "voice", 
    label: "Voice Only", 
    description: "Audio alerts only — no on-screen text.",
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" y1="19" x2="12" y2="23"/>
        <line x1="8" y1="23" x2="16" y2="23"/>
      </svg>
    )
  },
  { 
    id: "both", 
    label: "Voice + Text", 
    description: "Short voice prompts + compact transcript.",
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" y1="19" x2="12" y2="23"/>
        <line x1="8" y1="23" x2="16" y2="23"/>
        <path d="M21 10l-3 3m0-3l3 3"/>
      </svg>
    )
  },
  { 
    id: "text", 
    label: "Text Only", 
    description: "Silent guidance for review or demonstrations.",
    icon: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="2"/>
        <line x1="7" y1="8" x2="17" y2="8"/>
        <line x1="7" y1="12" x2="13" y2="12"/>
      </svg>
    )
  },
];

const TARGET_ICON_OPTIONS: Array<{ id: TargetIconStyle; label: string; description: string }> = [
  { id: "reticle", label: "Reticle", description: "Best for precise targeting" },
  { id: "crosshair", label: "Crosshair", description: "Sharper, minimal marker" },
  { id: "pulse", label: "Pulse", description: "High-visibility for teaching" },
];

const TARGET_ASSIST_OPTIONS: Array<{ id: TargetAssistOption; label: string; description: string }> = [
  { id: "target-lock", label: "Lock", description: "Keep marker fixed" },
  { id: "confidence-halo", label: "Confidence", description: "Show AI confidence" },
  { id: "approach-vector", label: "Vector", description: "Approach direction" },
  { id: "distance-cue", label: "Distance", description: "Spacing indicator" },
  { id: "label-anchor", label: "Labels", description: "Pin zone labels" },
  { id: "low-light-boost", label: "Low Light", description: "Dark-field boost" },
];

// ─── Semantic color mapping ────────────────────────────────────────────────────

const ZONE_SEMANTIC_MAP: Array<{ keywords: string[]; color: string; label: string }> = [
  { keywords: ["danger", "critical", "hazard", "risk", "caution", "warning", "nerve", "phrenic"], color: M.dangerZone, label: "High Risk" },
  { keywords: ["danger", "critical", "hazard", "risk", "warning", "nerve", "right atrium", "right vent"], color: "#ef4444", label: "Critical" },
  { keywords: ["avoid", "caution", "adjacent", "proximity", "fat", "epicardial", "fat pad"], color: M.caution, label: "Caution" },
  { keywords: ["atrium", "ventricle", "auricle", "pericardium", "fat", "esophagus"], color: M.warning, label: "Caution" },
  { keywords: ["target", "aim", "landmark", "root", "annulus", "commissure", "leaflet", "aortic root", "mitral", "tricuspid"], color: M.safe, label: "Target" },
  { keywords: ["aortic", "root", "annulus", "mv", "tv", "av"], color: M.primary, label: "Valve" },
  { keywords: ["tool", "grasper", "needle", "scissor", "instrument", "cannula", "trocars"], color: M.info, label: "Instrument" },
  { keywords: ["safe", "structure", "landscape", "reference", "landmarks"], color: M.success, label: "Safe" },
];

function getSemanticColor(zoneName: string): { color: string; suggestedLabel: string } {
  const lower = zoneName.toLowerCase().trim();
  for (const entry of ZONE_SEMANTIC_MAP) {
    for (const kw of entry.keywords) {
      if (lower.includes(kw)) {
        return { color: entry.color, suggestedLabel: entry.label };
      }
    }
  }
  return { color: M.safe, suggestedLabel: "Zone" };
}

const ZONE_PALETTE = [
  M.safe, "#22c55e", "#16a34a", "#15803d", "#166534",
  M.caution, "#eab308", "#ca8a04", "#a16207", "#854d0e",
  M.dangerZone, "#ef4444", "#dc2626", "#b91c1c", "#991b1b",
  M.primary, "#3b82f6", "#2563eb", "#1d4ed8", "#1e40af",
  M.info, "#06b6d4", "#0891b2", "#0e7490", "#155e75",
];

const SAVE_STORAGE_KEY = "cardiovis-phase-config";

// ─── Phase factory ────────────────────────────────────────────────────────────

function makePhaseItem(overrides?: Partial<PhaseItem>): PhaseItem {
  return {
    id: overrides?.id ?? crypto.randomUUID(),
    name: overrides?.name ?? "Phase",
    presetId: overrides?.presetId ?? "standard",
    config: { ...DEFAULT_PHASE_CONFIG },
    isCustom: overrides?.isCustom ?? true,
    ...overrides,
  };
}

// ─── Setup Wizard Props ───────────────────────────────────────────────────────

interface SetupWizardProps {
  phases: PhaseItem[];
  activePhaseId: string;
  activePhaseConfig: PhaseConfig;
  onSelectPhase: (id: string) => void;
  onAddPhase: () => void;
  onDeletePhase: (id: string) => void;
  onRenamePhase: (id: string, name: string) => void;
  onDuplicatePhase: (id: string) => void;
  onUpdateConfig: (updates: Partial<PhaseConfig>) => void;
  onApplyPreset: (presetId: string) => void;
  onUpdateZone: (zone: NamedZone) => void;
  onAddZone: () => void;
  onDeleteZone: (id: string) => void;
  onToggleTargetAssist: (option: TargetAssistOption) => void;
  onSave: () => void;
  onEnter: () => void;
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function AICopilotLayout({
  features,
  initialMasks,
  initialPoints,
}: AICopilotLayoutProps) {
  const [activeTab, setActiveTab] = useState<AppTab>("video");
  const [isConfigured, setIsConfigured] = useState(false);

  const defaultFeature = useMemo(
    () => features.find((feature) => feature.enabled) ?? features[0],
    [features]
  );
  const [selectedFeature, setSelectedFeature] = useState<FeatureId>(
    defaultFeature?.id ?? "feature_1"
  );

  const activeFeature = useMemo(
    () => features.find((feature) => feature.id === selectedFeature) ?? defaultFeature,
    [defaultFeature, features, selectedFeature]
  );

  const activeComponent = activeFeature?.componentOverrides?.[activeTab] ?? "default";
  const prefetchedFeatureDir = defaultFeature?.dir ?? "";

  // ── Phase state ──
  const [phases, setPhases] = useState<PhaseItem[]>(() => {
    if (typeof window === "undefined") {
      return [{ id: "phase-1", name: "Phase 1", presetId: "standard", config: { ...DEFAULT_PHASE_CONFIG }, isCustom: false }];
    }
    try {
      const saved = localStorage.getItem(SAVE_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as PhaseItem[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch { /* ignore */ }
    return [{ id: "phase-1", name: "Phase 1", presetId: "standard", config: { ...DEFAULT_PHASE_CONFIG }, isCustom: false }];
  });
  const [activePhaseId, setActivePhaseId] = useState(phases[0].id);

  const savePhases = () => {
    try {
      localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(phases));
    } catch { /* ignore */ }
  };

  const activePhase = useMemo(
    () => phases.find((p) => p.id === activePhaseId) ?? phases[0],
    [phases, activePhaseId]
  );

  const activePhaseConfig = activePhase?.config ?? DEFAULT_PHASE_CONFIG;

  // ── Phase mutations ──
  const addPhase = () => {
    const num = phases.length + 1;
    const newPhase = makePhaseItem({ name: `Phase ${num}` });
    setPhases((prev) => [...prev, newPhase]);
    setActivePhaseId(newPhase.id);
  };

  const deletePhase = (id: string) => {
    if (phases.length <= 1) return;
    setPhases((prev) => prev.filter((p) => p.id !== id));
    if (activePhaseId === id) {
      setActivePhaseId(phases[0].id);
    }
  };

  const renamePhase = (id: string, name: string) => {
    setPhases((prev) =>
      prev.map((p) => (p.id === id ? { ...p, name: name.trim() || "Phase" } : p))
    );
  };

  const duplicatePhase = (id: string) => {
    const src = phases.find((p) => p.id === id);
    if (!src) return;
    const copy = makePhaseItem({
      name: `${src.name} copy`,
      config: JSON.parse(JSON.stringify(src.config)),
      presetId: src.presetId,
      isCustom: true,
    });
    setPhases((prev) => [...prev, copy]);
    setActivePhaseId(copy.id);
  };

  const updatePhaseConfig = (updates: Partial<PhaseConfig>) => {
    setPhases((prev) =>
      prev.map((p) =>
        p.id === activePhaseId
          ? { ...p, config: { ...p.config, ...updates }, presetId: "custom" }
          : p
      )
    );
  };

  const applyPreset = (presetId: string) => {
    const preset = PRESETS[presetId];
    if (!preset) return;
    setPhases((prev) =>
      prev.map((p) =>
        p.id === activePhaseId
          ? {
              ...p,
              presetId,
              config: {
                ...preset.config,
                overlayColors: p.config.overlayColors,
              },
            }
          : p
      )
    );
  };

  const updateZoneColor = (zone: NamedZone) => {
    updatePhaseConfig({
      overlayColors: activePhaseConfig.overlayColors.map((z) =>
        z.id === zone.id ? zone : z
      ),
    });
  };

  const addZone = () => {
    const newZone: NamedZone = {
      id: crypto.randomUUID(),
      name: `Zone ${activePhaseConfig.overlayColors.length + 1}`,
      color: ZONE_PALETTE[activePhaseConfig.overlayColors.length % ZONE_PALETTE.length],
    };
    updatePhaseConfig({
      overlayColors: [...activePhaseConfig.overlayColors, newZone],
    });
  };

  const deleteZone = (id: string) => {
    if (activePhaseConfig.overlayColors.length <= 1) return;
    updatePhaseConfig({
      overlayColors: activePhaseConfig.overlayColors.filter((z) => z.id !== id),
    });
  };

  const toggleTargetAssist = (option: TargetAssistOption) => {
    const opts = activePhaseConfig.targetAssistOptions;
    const next = opts.includes(option)
      ? opts.filter((o) => o !== option)
      : [...opts, option];
    updatePhaseConfig({ targetAssistOptions: next });
  };

  if (!isConfigured) {
    return (
      <SetupWizard
        phases={phases}
        activePhaseId={activePhaseId}
        activePhaseConfig={activePhaseConfig}
        onSelectPhase={setActivePhaseId}
        onAddPhase={addPhase}
        onDeletePhase={deletePhase}
        onRenamePhase={renamePhase}
        onDuplicatePhase={duplicatePhase}
        onUpdateConfig={updatePhaseConfig}
        onApplyPreset={applyPreset}
        onUpdateZone={updateZoneColor}
        onAddZone={addZone}
        onDeleteZone={deleteZone}
        onToggleTargetAssist={toggleTargetAssist}
        onSave={savePhases}
        onEnter={() => { setActiveTab("video"); setIsConfigured(true); }}
      />
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-gray-50">
      <MedicalHeader
        selectedFeature={selectedFeature}
        features={features}
        onFeatureChange={(id) => setSelectedFeature(id as FeatureId)}
        onTabToggle={() => setActiveTab(activeTab === "video" ? "gallery" : "video")}
        activeTab={activeTab}
        guidanceMode={activePhaseConfig.guidanceMode}
        onPersonalize={() => setIsConfigured(false)}
      />
      <div className="flex flex-1 overflow-hidden">
        {activeComponent === "feature2" ? (
          <Feature2Tab activeTab={activeTab} feature={activeFeature} />
        ) : activeComponent === "feature3" ? (
          <Feature3VideoTab
            key={`${activeFeature?.id ?? "unknown"}-${activeTab}`}
            initialDir={activeFeature?.dir ?? ""}
            initialMasks={initialMasks}
            initialPoints={initialPoints}
            prefetchedDir={prefetchedFeatureDir}
            surgicalWorkspace
            initialShowOverlay={activePhaseConfig.showOverlay}
            initialShowFullLabels={activePhaseConfig.showFullLabels}
            initialShowToolZones={activePhaseConfig.showToolZones}
            guidanceMode={activePhaseConfig.guidanceMode}
            overlayColors={{
              target: activePhaseConfig.overlayColors[0]?.color ?? M.safe,
              avoid: activePhaseConfig.overlayColors[1]?.color ?? M.caution,
              danger: activePhaseConfig.overlayColors[2]?.color ?? M.dangerZone,
            }}
            targetIconStyle={activePhaseConfig.targetIconStyle}
          />
        ) : activeTab === "gallery" ? (
          <ImageGalleryTab
            key={`${activeFeature?.id ?? "unknown"}-gallery`}
            initialMasks={initialMasks}
            initialPoints={initialPoints}
            initialDir={activeFeature?.dir ?? ""}
          />
        ) : (
          <VideoPlayerTab
            key={`${activeFeature?.id ?? "unknown"}-video`}
            initialDir={activeFeature?.dir ?? ""}
            initialMasks={initialMasks}
            initialPoints={initialPoints}
            prefetchedDir={prefetchedFeatureDir}
            surgicalWorkspace
            initialShowOverlay={activePhaseConfig.showOverlay}
            initialShowFullLabels={activePhaseConfig.showFullLabels}
            guidanceMode={activePhaseConfig.guidanceMode}
            overlayColors={{
              target: activePhaseConfig.overlayColors[0]?.color ?? M.safe,
              avoid: activePhaseConfig.overlayColors[1]?.color ?? M.caution,
              danger: activePhaseConfig.overlayColors[2]?.color ?? M.dangerZone,
            }}
          />
        )}
      </div>
    </div>
  );
}

// ─── Medical Header ────────────────────────────────────────────────────────────

function MedicalHeader({
  selectedFeature,
  features,
  onFeatureChange,
  onTabToggle,
  activeTab,
  guidanceMode,
  onPersonalize,
}: {
  selectedFeature: FeatureId;
  features: FeatureConfig[];
  onFeatureChange: (id: string) => void;
  onTabToggle: () => void;
  activeTab: AppTab;
  guidanceMode: string;
  onPersonalize: () => void;
}) {
  return (
    <header className="flex min-h-[56px] items-center justify-between gap-4 border-b border-gray-200 bg-white px-6">
      <div className="flex min-w-0 items-center gap-4">
        {/* Medical Logo */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-100 bg-blue-50">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" className="text-blue-600">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <div>
            <div className="text-sm font-semibold text-gray-900">CARDIOVIS</div>
            <div className="text-xs text-gray-500">Surgical Guidance</div>
          </div>
        </div>

        <div className="h-8 w-px bg-gray-200" />

        <select
          value={selectedFeature}
          onChange={(e) => onFeatureChange(e.target.value)}
          className="h-9 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none transition-colors hover:border-gray-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
        >
          {features.map((f) => (
            <option key={f.id} value={f.id} disabled={!f.enabled}>
              {f.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={onTabToggle}
          className="h-9 rounded-lg border border-gray-200 bg-white px-4 text-sm text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
        >
          {activeTab === "video" ? "Dataset Preview" : "Hazard Awareness"}
        </button>
      </div>

      <div className="flex items-center gap-3">
        <span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
          {guidanceMode === "both" ? "Voice + Text" : guidanceMode === "voice" ? "Voice" : "Text Only"}
        </span>

        <button
          type="button"
          onClick={onPersonalize}
          className="flex h-9 items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 text-sm font-medium text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-2.82 1.18V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 1.18-2.82V9a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1.82 1.18l.06.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0 1.82-1.18V9a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0-1.18 1.82l.06.06a2 2 0 0 1 2.83 2.83l-.06-.06a1.65 1.65 0 0 0-.33-1.82V9z"/>
          </svg>
          Settings
        </button>
      </div>
    </header>
  );
}

// ─── Setup Wizard - Medical Clean Design ──────────────────────────────────────

function SetupWizard({
  phases,
  activePhaseId,
  activePhaseConfig,
  onSelectPhase,
  onAddPhase,
  onDeletePhase,
  onRenamePhase,
  onDuplicatePhase,
  onUpdateConfig,
  onApplyPreset,
  onUpdateZone,
  onAddZone,
  onDeleteZone,
  onToggleTargetAssist,
  onSave,
  onEnter,
}: SetupWizardProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [saveFlash, setSaveFlash] = useState(false);
  const [previewHint, setPreviewHint] = useState<string>("guidance");

  const activePhase = phases.find((p) => p.id === activePhaseId) ?? phases[0];

  const startRename = (phase: PhaseItem) => {
    setRenamingId(phase.id);
    setRenameValue(phase.name);
  };

  const commitRename = () => {
    if (renamingId) onRenamePhase(renamingId, renameValue);
    setRenamingId(null);
  };

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-gray-50">
      {/* ── Left Panel: Phase Manager ── */}
      <aside className="flex w-72 shrink-0 flex-col border-r border-gray-200 bg-white">
        {/* Header */}
        <div className="border-b border-gray-200 px-5 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-blue-100 bg-blue-50">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" className="text-blue-600">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <div>
              <div className="text-base font-semibold text-gray-900">CARDIOVIS</div>
              <div className="text-xs text-gray-500">Procedure Configuration</div>
            </div>
          </div>
          
          <div className="mt-4">
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wider">Phase Manager</p>
            <p className="mt-1 text-sm text-gray-600 leading-relaxed">
              Configure each phase independently for optimal surgical guidance.
            </p>
          </div>
        </div>

        {/* Phase List */}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-gray-500 uppercase tracking-wider">Phases</span>
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
              {phases.length}
            </span>
          </div>

          <div className="space-y-2">
            {phases.map((phase, idx) => {
              const isActive = phase.id === activePhaseId;
              return (
                <button
                  key={phase.id}
                  onClick={() => onSelectPhase(phase.id)}
                  className={`group relative flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-all ${
                    isActive 
                      ? "bg-blue-50 border border-blue-200" 
                      : "bg-white border border-gray-200 hover:bg-gray-50 hover:border-gray-300"
                  }`}
                >
                  {/* Phase number badge */}
                  <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${
                    isActive 
                      ? "bg-blue-600 text-white" 
                      : "bg-gray-100 text-gray-600"
                  }`}>
                    {idx + 1}
                  </div>

                  {/* Phase name */}
                  {renamingId === phase.id ? (
                    <input
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRename();
                        if (e.key === "Escape") setRenamingId(null);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="min-w-0 flex-1 bg-transparent text-sm font-medium text-gray-900 outline-none border-b-2 border-blue-500"
                    />
                  ) : (
                    <span className={`min-w-0 flex-1 truncate text-sm font-medium ${isActive ? "text-blue-900" : "text-gray-700"}`}>
                      {phase.name}
                    </span>
                  )}

                  {/* Action buttons */}
                  <div className={`absolute right-2 top-1/2 -translate-y-1/2 items-center gap-1 ${isActive ? "flex" : "hidden group-hover:flex"}`}>
                    <button
                      onClick={(e) => { e.stopPropagation(); startRename(phase); }}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-200 hover:text-gray-600"
                      title="Rename"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                      </svg>
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); onDuplicatePhase(phase.id); }}
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-200 hover:text-gray-600"
                      title="Duplicate"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="9" y="9" width="13" height="13" rx="2"/>
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                      </svg>
                    </button>
                    {phases.length > 1 && (
                      <button
                        onClick={(e) => { e.stopPropagation(); onDeletePhase(phase.id); }}
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-gray-400 hover:bg-red-100 hover:text-red-600"
                        title="Delete"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="3 6 5 6 21 6"/>
                          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                        </svg>
                      </button>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Add Phase Button */}
          <button
            type="button"
            onClick={onAddPhase}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gray-300 py-2.5 text-sm font-medium text-gray-500 transition-colors hover:border-gray-400 hover:bg-gray-50 hover:text-gray-700"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="12" y1="5" x2="12" y2="19"/>
              <line x1="5" y1="12" x2="19" y2="12"/>
            </svg>
            Add Phase
          </button>
        </div>

        {/* Footer */}
        <div className="border-t border-gray-200 p-4 space-y-2">
          <button
            type="button"
            onClick={() => { onSave(); setSaveFlash(true); setTimeout(() => setSaveFlash(false), 1500); }}
            className={`flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium transition-all ${
              saveFlash 
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200" 
                : "bg-gray-100 text-gray-700 hover:bg-gray-200"
            }`}
          >
            {saveFlash ? (
              <>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="20 6 9 17 4 12"/>
                </svg>
                Configuration Saved
              </>
            ) : (
              <>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
                  <polyline points="17 21 17 13 7 13 7 21"/>
                  <polyline points="7 3 7 8 15 8"/>
                </svg>
                Save Configuration
              </>
            )}
          </button>
          
          <button
            type="button"
            onClick={onEnter}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
          >
            Enter Workspace
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="5" y1="12" x2="19" y2="12"/>
              <polyline points="12 5 19 12 12 19"/>
            </svg>
          </button>
        </div>
      </aside>

      {/* ── Right Panel: Configuration ── */}
      <main className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Top Bar */}
        <div className="flex items-center justify-between border-b border-gray-200 bg-white px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              {activePhase?.name ?? "Phase"} Configuration
            </h2>
            <p className="text-sm text-gray-500">
              Adjust settings for this surgical phase
            </p>
          </div>

          {/* Presets */}
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-500">Presets:</span>
            {PRESET_KEYS.map((key) => {
              const preset = PRESETS[key];
              const isActive = activePhase?.presetId === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onApplyPreset(key)}
                  title={preset.description}
                  className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? "border-blue-300 bg-blue-50 text-blue-700"
                      : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Config Area */}
        <div className="flex flex-1 overflow-y-auto">
          <div className="grid w-full grid-cols-[1fr_400px] gap-0">
            {/* ── Left: Configuration Options ── */}
            <div className="space-y-6 overflow-y-auto px-6 py-5" style={{ borderRight: `1px solid ${M.border}` }}>
              
              {/* Guidance Mode */}
              <MedicalSection
                label="Guidance Mode"
                description="How the copilot communicates with the surgeon."
              >
                <div className="grid grid-cols-3 gap-3">
                  {GUIDANCE_OPTIONS.map((opt) => {
                    const isActive = activePhaseConfig.guidanceMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateConfig({ guidanceMode: opt.id })}
                        onMouseEnter={() => setPreviewHint("guidance")}
                        className={`flex flex-col items-center gap-3 rounded-xl p-4 text-center transition-all ${
                          isActive
                            ? "border-2 border-blue-500 bg-blue-50"
                            : "border border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50"
                        }`}
                      >
                        <div className={isActive ? "text-blue-600" : "text-gray-400"}>
                          {opt.icon}
                        </div>
                        <span className={`text-sm font-medium ${isActive ? "text-blue-700" : "text-gray-700"}`}>
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-3 text-sm text-gray-500">
                  {GUIDANCE_OPTIONS.find((o) => o.id === activePhaseConfig.guidanceMode)?.description}
                </p>
              </MedicalSection>

              {/* Zone Colors */}
              <MedicalSection
                label="Zone Colors"
                description="Define anatomical regions and their alert colors."
              >
                <div className="space-y-3">
                  {activePhaseConfig.overlayColors.map((zone) => (
                    <ZoneEditor
                      key={zone.id}
                      zone={zone}
                      onUpdate={onUpdateZone}
                      onDelete={activePhaseConfig.overlayColors.length > 1 ? () => onDeleteZone(zone.id) : undefined}
                    />
                  ))}

                  <button
                    type="button"
                    onClick={onAddZone}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-gray-300 py-2.5 text-sm font-medium text-gray-500 transition-colors hover:border-gray-400 hover:bg-gray-50 hover:text-gray-700"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <line x1="12" y1="5" x2="12" y2="19"/>
                      <line x1="5" y1="12" x2="19" y2="12"/>
                    </svg>
                    Add Zone
                  </button>
                </div>
              </MedicalSection>

              {/* Target Icon */}
              <MedicalSection
                label="Target Icon"
                description="Choose the visual marker for targeting."
              >
                <div className="grid grid-cols-3 gap-3">
                  {TARGET_ICON_OPTIONS.map((opt) => {
                    const isActive = activePhaseConfig.targetIconStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onUpdateConfig({ targetIconStyle: opt.id })}
                        onMouseEnter={() => setPreviewHint("target")}
                        className={`flex flex-col items-center gap-2 rounded-xl p-4 transition-all ${
                          isActive
                            ? "border-2 border-green-500 bg-green-50"
                            : "border border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50"
                        }`}
                      >
                        <TargetIconPreview styleName={opt.id} color={activePhaseConfig.overlayColors[0]?.color ?? M.safe} />
                        <span className={`text-sm font-medium ${isActive ? "text-green-700" : "text-gray-700"}`}>
                          {opt.label}
                        </span>
                        <span className="text-xs text-gray-400">{opt.description}</span>
                      </button>
                    );
                  })}
                </div>
              </MedicalSection>

              {/* Target Behavior */}
              <MedicalSection
                label="Target Behavior"
                description="Select which assist features are active."
              >
                <div className="grid grid-cols-2 gap-2">
                  {TARGET_ASSIST_OPTIONS.map((opt) => {
                    const isActive = activePhaseConfig.targetAssistOptions.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onToggleTargetAssist(opt.id)}
                        onMouseEnter={() => setPreviewHint("target")}
                        className={`flex items-center gap-3 rounded-xl px-4 py-3 text-left transition-all ${
                          isActive
                            ? "border border-green-200 bg-green-50"
                            : "border border-gray-200 bg-white hover:bg-gray-50"
                        }`}
                      >
                        <div className={`flex h-5 w-5 shrink-0 items-center justify-center rounded ${
                          isActive ? "bg-green-500" : "border border-gray-300 bg-white"
                        }`}>
                          {isActive && (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3">
                              <polyline points="20 6 9 17 4 12"/>
                            </svg>
                          )}
                        </div>
                        <div>
                          <div className={`text-sm font-medium ${isActive ? "text-green-700" : "text-gray-700"}`}>
                            {opt.label}
                          </div>
                          <div className="text-xs text-gray-400">{opt.description}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </MedicalSection>

              {/* Visual Assist */}
              <MedicalSection
                label="Visual Display"
                description="General display options."
              >
                <div className="grid grid-cols-2 gap-3">
                  <MedicalToggle
                    label="Show Overlays"
                    description="Display zone boundaries"
                    active={activePhaseConfig.showOverlay}
                    onClick={() => onUpdateConfig({ showOverlay: !activePhaseConfig.showOverlay })}
                  />
                  <MedicalToggle
                    label="Full Labels"
                    description="Show complete zone names"
                    active={activePhaseConfig.showFullLabels}
                    onClick={() => onUpdateConfig({ showFullLabels: !activePhaseConfig.showFullLabels })}
                  />
                  <MedicalToggle
                    label="Tool Zones"
                    description="Highlight instrument areas"
                    active={activePhaseConfig.showToolZones}
                    onClick={() => onUpdateConfig({ showToolZones: !activePhaseConfig.showToolZones })}
                  />
                  <MedicalRiskToggle
                    value={activePhaseConfig.riskSensitivity}
                    onChange={(v) => onUpdateConfig({ riskSensitivity: v })}
                  />
                </div>
              </MedicalSection>
            </div>

            {/* ── Right: Live Preview ── */}
            <div className="flex flex-col bg-gray-50">
              <div className="flex items-center gap-2 border-b border-gray-200 bg-white px-4 py-3">
                <div className="flex h-3 w-3 items-center justify-center">
                  <div className="h-2 w-2 rounded-full bg-emerald-500" />
                </div>
                <span className="text-sm font-medium text-gray-700">
                  Live Preview
                </span>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                <MedicalPreview
                  config={activePhaseConfig}
                  hint={previewHint}
                />
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

// ─── Medical Section ───────────────────────────────────────────────────────────

function MedicalSection({
  label,
  description,
  children,
}: {
  label: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-gray-900">
          {label}
        </h3>
        <p className="mt-1 text-sm text-gray-500">{description}</p>
      </div>
      {children}
    </section>
  );
}

// ─── Medical Toggle ────────────────────────────────────────────────────────────

function MedicalToggle({ 
  label, 
  description,
  active, 
  onClick 
}: { 
  label: string; 
  description?: string;
  active: boolean; 
  onClick: () => void 
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center justify-between rounded-xl px-4 py-3 text-left transition-all ${
        active
          ? "border border-blue-200 bg-blue-50"
          : "border border-gray-200 bg-white hover:bg-gray-50"
      }`}
    >
      <div>
        <div className={`text-sm font-medium ${active ? "text-blue-700" : "text-gray-700"}`}>
          {label}
        </div>
        {description && (
          <div className="text-xs text-gray-400">{description}</div>
        )}
      </div>
      <div className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${active ? "bg-blue-600" : "bg-gray-300"}`}>
        <div className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${active ? "translate-x-5" : "translate-x-0.5"}`} />
      </div>
    </button>
  );
}

// ─── Risk Toggle ──────────────────────────────────────────────────────────────

function MedicalRiskToggle({
  value,
  onChange,
}: {
  value: "standard" | "high";
  onChange: (v: "standard" | "high") => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(value === "standard" ? "high" : "standard")}
      className={`flex flex-col items-center gap-1 rounded-xl px-4 py-3 text-center transition-all ${
        value === "high"
          ? "border border-red-200 bg-red-50"
          : "border border-gray-200 bg-white hover:bg-gray-50"
      }`}
    >
      <span className="text-xs font-medium text-gray-500">Risk Sensitivity</span>
      <span className={`text-sm font-semibold ${value === "high" ? "text-red-600" : "text-gray-600"}`}>
        {value === "high" ? "High" : "Standard"}
      </span>
      {value === "high" && (
        <span className="text-xs text-red-500">More alerts enabled</span>
      )}
    </button>
  );
}

// ─── Zone Editor ───────────────────────────────────────────────────────────────

function ZoneEditor({
  zone,
  onUpdate,
  onDelete,
}: {
  zone: NamedZone;
  onUpdate: (zone: NamedZone) => void;
  onDelete?: () => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(zone.name);

  const handleNameBlur = () => {
    setIsEditing(false);
    if (name.trim() !== zone.name) {
      onUpdate({ ...zone, name: name.trim() || zone.name });
    }
  };

  return (
    <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
      <input
        type="color"
        value={zone.color}
        onChange={(e) => onUpdate({ ...zone, color: e.target.value })}
        className="h-8 w-8 shrink-0 cursor-pointer rounded-lg border-2 border-white shadow-sm"
        style={{ padding: 0 }}
      />
      {isEditing ? (
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={handleNameBlur}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleNameBlur();
            if (e.key === "Escape") {
              setName(zone.name);
              setIsEditing(false);
            }
          }}
          className="min-w-0 flex-1 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-blue-100"
        />
      ) : (
        <span 
          className="min-w-0 flex-1 cursor-text text-sm font-medium text-gray-700"
          onClick={() => setIsEditing(true)}
        >
          {zone.name}
        </span>
      )}
      <div 
        className="h-6 w-6 shrink-0 rounded-lg border-2"
        style={{ backgroundColor: zone.color, borderColor: "transparent" }}
      />
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-red-100 hover:text-red-600"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      )}
    </div>
  );
}

// ─── Target Icon Preview ───────────────────────────────────────────────────────

function TargetIconPreview({ styleName, color }: { styleName: string; color: string }) {
  if (styleName === "reticle") {
    return (
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
        <circle cx="20" cy="20" r="15" stroke={color} strokeWidth="2"/>
        <circle cx="20" cy="20" r="8" stroke={color} strokeWidth="1.5"/>
        <circle cx="20" cy="20" r="3" fill={color}/>
        <line x1="20" y1="2" x2="20" y2="8" stroke={color} strokeWidth="1.5"/>
        <line x1="20" y1="32" x2="20" y2="38" stroke={color} strokeWidth="1.5"/>
        <line x1="2" y1="20" x2="8" y2="20" stroke={color} strokeWidth="1.5"/>
        <line x1="32" y1="20" x2="38" y2="20" stroke={color} strokeWidth="1.5"/>
      </svg>
    );
  }
  if (styleName === "crosshair") {
    return (
      <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
        <line x1="20" y1="4" x2="20" y2="14" stroke={color} strokeWidth="2"/>
        <line x1="20" y1="26" x2="20" y2="36" stroke={color} strokeWidth="2"/>
        <line x1="4" y1="20" x2="14" y2="20" stroke={color} strokeWidth="2"/>
        <line x1="26" y1="20" x2="36" y2="20" stroke={color} strokeWidth="2"/>
        <circle cx="20" cy="20" r="4" fill={color}/>
      </svg>
    );
  }
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
      <circle cx="20" cy="20" r="6" fill={color}/>
      <circle cx="20" cy="20" r="12" stroke={color} strokeWidth="2" strokeDasharray="4 2"/>
      <circle cx="20" cy="20" r="16" stroke={color} strokeWidth="1" strokeOpacity="0.5"/>
    </svg>
  );
}

// ─── Medical Preview ───────────────────────────────────────────────────────────

function MedicalPreview({
  config,
  hint,
}: {
  config: PhaseConfig;
  hint: string;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="mb-4 text-sm font-medium text-gray-700">Preview</div>
      
      {/* Zone Colors Preview */}
      <div className="mb-4">
        <p className="mb-2 text-xs text-gray-500">Zone Colors</p>
        <div className="flex gap-2">
          {config.overlayColors.map((zone) => (
            <div key={zone.id} className="flex items-center gap-2">
              <div 
                className="h-4 w-4 rounded"
                style={{ backgroundColor: zone.color }}
              />
              <span className="text-xs text-gray-600">{zone.name}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Guidance Mode Preview */}
      <div className="mb-4">
        <p className="mb-2 text-xs text-gray-500">Guidance Mode</p>
        <span className="inline-flex items-center rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
          {config.guidanceMode === "both" ? "Voice + Text" : config.guidanceMode === "voice" ? "Voice Only" : "Text Only"}
        </span>
      </div>

      {/* Target Icon Preview */}
      <div className="mb-4">
        <p className="mb-2 text-xs text-gray-500">Target Icon</p>
        <TargetIconPreview styleName={config.targetIconStyle} color={config.overlayColors[0]?.color ?? M.safe} />
      </div>

      {/* Risk Sensitivity */}
      <div>
        <p className="mb-2 text-xs text-gray-500">Risk Sensitivity</p>
        <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${
          config.riskSensitivity === "high" 
            ? "bg-red-50 text-red-700" 
            : "bg-gray-100 text-gray-700"
        }`}>
          {config.riskSensitivity === "high" ? "High" : "Standard"}
        </span>
      </div>
    </div>
  );
}
