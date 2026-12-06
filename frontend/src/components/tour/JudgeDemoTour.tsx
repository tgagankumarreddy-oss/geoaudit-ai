"use client";

import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  Radar,
  Satellite,
  ScanEye,
  ShieldCheck,
  X,
} from "lucide-react";

export interface JudgeTourStepMeta {
  title: string;
  subtitle: string;
  description: string;
  badge: string;
  icon: typeof ScanEye;
}

export const JUDGE_TOUR_STEPS: JudgeTourStepMeta[] = [
  {
    title: "Neuro-Symbolic Inspection",
    subtitle: "Inspect Mode · LB-01 (Hussain Sagar Lakebed Buffer)",
    badge: "Step 1 of 5",
    description:
      "3-Agent pipeline (Vision -> PostGIS 3.6 -> Compliance) streams live via SSE and grounds every enforcement notice in deterministic ST_Intersects math.",
    icon: ScanEye,
  },
  {
    title: "Multi-Object ST_Union Deduplication",
    subtitle: "Inspect Mode · RF-02 (Nallamala Reserved Forest Corridor)",
    badge: "Step 2 of 5",
    description:
      "Detects multiple physical anomalies simultaneously and merges them with PostGIS ST_Union so overlapping detections never double-count area (24,797.70 m²).",
    icon: Compass,
  },
  {
    title: "Global Live Satellite Engine",
    subtitle: "Inspect Mode · AM-06 (Amazon Tapajós) · Before / After",
    badge: "Step 3 of 5",
    description:
      "Stitches real historical Esri World Imagery Wayback tiles paired with Sentinel-2 L2A STAC telemetry inside a draggable swipe curtain slider.",
    icon: Satellite,
  },
  {
    title: "Autonomous Patrol & FinOps Pre-Filter",
    subtitle: "Patrol Mode · 8-Parcel Triage Queue",
    badge: "Step 4 of 5",
    description:
      "Sweeps every monitored parcel, ranks verified CRITICAL breaches first, and skips unchanged baselines like CW-05 as ZERO_COST_SKIP to save Gemini API calls.",
    icon: Radar,
  },
  {
    title: "Grounded Spatial Copilot & Cryptographic PDF",
    subtitle: "Insights Mode · Ctrl+K & Tamper-Evident Dossier",
    badge: "Step 5 of 5",
    description:
      "Verify 100% PostGIS grounding and ST_Union metrics, press Ctrl+K to query Neon PostGIS in plain English, or click Download Official PDF for a SHA-256 + QR dossier.",
    icon: ShieldCheck,
  },
];

interface JudgeDemoTourProps {
  isOpen: boolean;
  currentStep: number;
  onStepChange: (nextStep: number) => void;
  onClose: () => void;
}

export default function JudgeDemoTour({
  isOpen,
  currentStep,
  onStepChange,
  onClose,
}: JudgeDemoTourProps) {
  const totalSteps = JUDGE_TOUR_STEPS.length;
  const safeIdx = Math.max(0, Math.min(totalSteps - 1, currentStep));
  const meta = JUDGE_TOUR_STEPS[safeIdx];
  const Icon = meta.icon;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const targetTag = (event.target as HTMLElement | null)?.tagName;
      if (
        targetTag === "INPUT" ||
        targetTag === "TEXTAREA" ||
        targetTag === "SELECT"
      ) {
        return;
      }
      if (event.key === "Escape") {
        onClose();
      } else if (event.key === "ArrowRight") {
        if (safeIdx < totalSteps - 1) {
          onStepChange(safeIdx + 1);
        } else {
          onClose();
        }
      } else if (event.key === "ArrowLeft") {
        if (safeIdx > 0) {
          onStepChange(safeIdx - 1);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, safeIdx, totalSteps, onStepChange, onClose]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.98 }}
          transition={{ duration: 0.2 }}
          aria-label="Interactive 60-Second Judge Tour"
          className="fixed bottom-4 left-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 overflow-hidden rounded-2xl border border-slate-700 bg-[#0F172A] text-slate-100 shadow-2xl sm:left-auto sm:right-5 sm:translate-x-0"
        >
          {/* Top Accent & Header */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/15 text-emerald-400">
                <Icon className="h-4 w-4" />
              </div>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-300">
                {meta.badge}
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <span>Skip Tour</span>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Step Copy */}
          <div className="space-y-1.5 px-4 py-3.5">
            <h3 className="text-sm font-bold text-white">{meta.title}</h3>
            <p className="font-mono text-xs text-emerald-300">{meta.subtitle}</p>
            <p className="pt-1 text-xs leading-relaxed text-slate-300">
              {meta.description}
            </p>
          </div>

          {/* Footer: Dots + Back / Next */}
          <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/70 px-4 py-3">
            <div className="flex items-center gap-1.5" aria-label="Tour progress">
              {JUDGE_TOUR_STEPS.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onStepChange(idx)}
                  aria-label={`Go to step ${idx + 1}`}
                  className={`h-2 rounded-full transition-all ${
                    idx === safeIdx
                      ? "w-5 bg-[#059669]"
                      : "w-2 bg-slate-600 hover:bg-slate-500"
                  }`}
                />
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safeIdx === 0}
                onClick={() => onStepChange(safeIdx - 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back</span>
              </button>

              {safeIdx < totalSteps - 1 ? (
                <button
                  type="button"
                  onClick={() => onStepChange(safeIdx + 1)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#059669] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                >
                  <span>Next</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#059669] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                >
                  <span>Finish Tour</span>
                  <ShieldCheck className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
