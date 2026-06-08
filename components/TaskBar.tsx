"use client";

import { useRef, useState, useEffect } from "react";
import type { FeatureConfig, FeatureId } from "@/lib/features";

export type AppTab = "gallery" | "video";

interface TaskBarProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  features: FeatureConfig[];
  selectedFeature: FeatureId;
  onFeatureChange: (featureId: FeatureId) => void;
}

const TABS: { id: AppTab; label: string; icon: React.ReactNode }[] = [
  { 
    id: "video", 
    label: "Hazard Awareness",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M23 7l-7 5 7 5V7z"/>
        <rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
      </svg>
    )
  },
  { 
    id: "gallery", 
    label: "Dataset Preview",
    icon: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="7" height="7"/>
        <rect x="14" y="3" width="7" height="7"/>
        <rect x="14" y="14" width="7" height="7"/>
        <rect x="3" y="14" width="7" height="7"/>
      </svg>
    )
  },
];

export default function TaskBar({
  activeTab,
  onTabChange,
  features,
  selectedFeature,
  onFeatureChange,
}: TaskBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [featureMenuOpen, setFeatureMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const featureMenuRef = useRef<HTMLDivElement>(null);
  const activeFeature = features.find((feature) => feature.id === selectedFeature);
  const enabledCount = features.filter((feature) => feature.enabled).length;

  useEffect(() => {
    if (!menuOpen && !featureMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (featureMenuRef.current && !featureMenuRef.current.contains(e.target as Node)) {
        setFeatureMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [featureMenuOpen, menuOpen]);

  return (
    <header className="relative z-[60] border-b border-gray-200 bg-white shadow-sm">
      <div className="flex min-h-16 items-center justify-between gap-4 px-5 py-2.5">
        {/* Left section: Logo and Feature Selector */}
        <div className="flex min-w-0 items-center gap-6">
          {/* Logo */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-blue-100 bg-blue-50">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" className="text-blue-600">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-gray-900">
                CARDIOVIS
              </div>
              <p className="text-[10px] text-gray-500 uppercase tracking-wider">
                Procedure Focus
              </p>
              <p className="truncate text-xs text-gray-700">
                {activeFeature?.summary ?? "Phase-specific surgical guidance"}
              </p>
            </div>
          </div>

          {/* Feature Selector */}
          <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-gray-500">
                Phase
              </p>
              <div className="relative mt-1" ref={featureMenuRef}>
                <button
                  id="feature-selector"
                  type="button"
                  onClick={() => setFeatureMenuOpen((value) => !value)}
                  className={`flex min-w-[172px] items-center justify-between rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                    featureMenuOpen
                      ? "border-blue-300 bg-white text-gray-900"
                      : "border-gray-200 bg-white text-gray-700 hover:border-gray-300"
                  }`}
                >
                  <span>{activeFeature?.label ?? selectedFeature}</span>
                  <svg 
                    className={`h-4 w-4 text-gray-400 transition-transform ${featureMenuOpen ? "rotate-180" : ""}`} 
                    viewBox="0 0 20 20" 
                    fill="currentColor"
                  >
                    <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                  </svg>
                </button>

                {featureMenuOpen && (
                  <div className="absolute left-0 top-[calc(100%+8px)] z-[90] min-w-full overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg">
                    {features.map((feature) => {
                      const isSelected = feature.id === selectedFeature;
                      return (
                        <button
                          key={feature.id}
                          type="button"
                          disabled={!feature.enabled}
                          onClick={() => {
                            if (!feature.enabled) return;
                            onFeatureChange(feature.id);
                            setFeatureMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between px-4 py-2.5 text-left text-sm transition-colors ${
                            !feature.enabled
                              ? "cursor-not-allowed text-gray-400"
                              : isSelected
                                ? "bg-blue-50 text-blue-700"
                                : "text-gray-700 hover:bg-gray-50"
                          }`}
                        >
                          <span>{feature.label}{!feature.enabled ? " (Coming soon)" : ""}</span>
                          {isSelected && feature.enabled ? (
                            <svg className="h-4 w-4 text-blue-600" viewBox="0 0 20 20" fill="currentColor">
                              <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                            </svg>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            <div className="hidden lg:block border-l border-gray-200 pl-3">
              <p className="text-[10px] uppercase tracking-wider text-gray-500">
                Availability
              </p>
              <p className="mt-1 text-sm text-gray-700">
                {enabledCount}/{features.length} procedure modes ready
              </p>
              {!activeFeature?.enabled && activeFeature?.disabledReason && (
                <p className="mt-1 text-xs text-amber-600">{activeFeature.disabledReason}</p>
              )}
            </div>
          </div>

          {/* Tab Navigation */}
          <nav className="flex items-center gap-1 rounded-xl border border-gray-200 bg-gray-50 p-1">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => onTabChange(tab.id)}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                  activeTab === tab.id
                    ? "bg-white text-gray-900 shadow-sm"
                    : "text-gray-600 hover:text-gray-900 hover:bg-white/50"
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        {/* Right section: Status and Settings */}
        <div className="flex shrink-0 items-center gap-3">
          {/* Status Badge */}
          <div className="hidden lg:flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            System Ready
          </div>

          {/* Settings Menu */}
          <div className="relative z-[70] flex items-center" ref={menuRef}>
            <button
              onClick={() => setMenuOpen((v) => !v)}
              title="Settings"
              className={`flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
                menuOpen 
                  ? "border-gray-300 bg-gray-100 text-gray-700" 
                  : "border-gray-200 bg-gray-50 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
              }`}
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3"/>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
              </svg>
            </button>

            {menuOpen && (
              <div className="absolute right-0 top-12 z-[80] min-w-48 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg">
                <div className="border-b border-gray-100 px-4 py-3">
                  <p className="text-xs font-medium text-gray-900">Settings</p>
                </div>
                <button
                  onClick={() => setMenuOpen(false)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
                >
                  <svg className="h-4 w-4 text-red-500" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="12" cy="12" r="6"/>
                  </svg>
                  Capture Screenshot
                </button>
                <button
                  onClick={() => setMenuOpen(false)}
                  className="flex w-full items-center gap-3 px-4 py-2.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
                >
                  <svg className="h-4 w-4 text-gray-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"/>
                    <polyline points="12 6 12 12 16 14"/>
                  </svg>
                  Session History
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
