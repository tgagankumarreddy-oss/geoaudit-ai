"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  FileImage,
  Loader2,
  MapPin,
  Play,
  UploadCloud,
  X,
} from "lucide-react";

import type { ParcelSummary } from "@/types/audit";

interface CustomUploadModalProps {
  isOpen: boolean;
  parcel: ParcelSummary | null;
  isRunning: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmitUpload: (params: {
    parcelCode: string;
    beforeFile: File;
    afterFile: File;
  }) => Promise<boolean>;
}

const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

function validateImageFile(file: File): string | null {
  if (!ALLOWED_TYPES.has(file.type)) {
    return `"${file.name}" has unsupported format (${file.type || "unknown"}). Use PNG, JPEG, or WEBP.`;
  }
  if (file.size === 0) {
    return `"${file.name}" is empty.`;
  }
  if (file.size > MAX_FILE_BYTES) {
    return `"${file.name}" exceeds the 10 MB limit (${(file.size / (1024 * 1024)).toFixed(2)} MB).`;
  }
  return null;
}

function ImageDropSlot({
  label,
  badge,
  file,
  previewUrl,
  disabled,
  onSelectFile,
  onClear,
}: {
  label: string;
  badge: string;
  file: File | null;
  previewUrl: string | null;
  disabled: boolean;
  onSelectFile: (file: File) => void;
  onClear: () => void;
}) {
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLLabelElement>) => {
      e.preventDefault();
      setIsDragging(false);
      if (disabled) return;
      const dropped = e.dataTransfer.files?.[0];
      if (dropped) {
        onSelectFile(dropped);
      }
    },
    [disabled, onSelectFile]
  );

  return (
    <div className="flex flex-col rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-slate-800">{label}</span>
        <span className="rounded border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-xs text-slate-600">
          {badge}
        </span>
      </div>

      {previewUrl && file ? (
        <div className="space-y-2.5">
          <div className="relative aspect-[4/3] overflow-hidden rounded-lg border border-[#E2E8F0] bg-slate-900">
            <img
              src={previewUrl}
              alt={label}
              className="h-full w-full object-cover"
            />
            {!disabled && (
              <button
                type="button"
                onClick={onClear}
                aria-label={`Remove ${label}`}
                className="absolute top-2 right-2 rounded-md border border-slate-700 bg-[#0F172A]/85 p-1 text-white transition hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
            <span className="flex items-center gap-1.5 truncate font-medium text-slate-800">
              <FileImage className="h-3.5 w-3.5 shrink-0 text-[#059669]" />
              <span className="truncate">{file.name}</span>
            </span>
            <span className="shrink-0 font-mono text-slate-500">
              {(file.size / 1024).toFixed(0)} KB
            </span>
          </div>
        </div>
      ) : (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex aspect-[4/3] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 text-center transition ${
            isDragging
              ? "border-emerald-500 bg-emerald-50/70"
              : "border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50"
          } ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
        >
          <UploadCloud className="mb-2 h-7 w-7 text-slate-400" />
          <span className="text-[13px] font-medium text-slate-700">
            Drop image or click to browse
          </span>
          <span className="mt-1 text-xs text-slate-500">
            PNG, JPEG, WEBP &middot; max 10 MB
          </span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={disabled}
            onChange={(e) => {
              const selected = e.target.files?.[0];
              if (selected) {
                onSelectFile(selected);
              }
            }}
            className="hidden"
          />
        </label>
      )}
    </div>
  );
}

export default function CustomUploadModal({
  isOpen,
  parcel,
  isRunning,
  errorMessage,
  onClose,
  onSubmitUpload,
}: CustomUploadModalProps) {
  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [beforePreview, setBeforePreview] = useState<string | null>(null);
  const [afterPreview, setAfterPreview] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!beforeFile) {
      setBeforePreview(null);
      return;
    }
    const url = URL.createObjectURL(beforeFile);
    setBeforePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [beforeFile]);

  useEffect(() => {
    if (!afterFile) {
      setAfterPreview(null);
      return;
    }
    const url = URL.createObjectURL(afterFile);
    setAfterPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [afterFile]);

  const handleSelectBefore = (file: File) => {
    const err = validateImageFile(file);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    setBeforeFile(file);
  };

  const handleSelectAfter = (file: File) => {
    const err = validateImageFile(file);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    setAfterFile(file);
  };

  const handleSubmit = async () => {
    if (!parcel || !beforeFile || !afterFile || isRunning) {
      return;
    }
    const ok = await onSubmitUpload({
      parcelCode: parcel.parcel_code,
      beforeFile,
      afterFile,
    });
    if (ok) {
      setBeforeFile(null);
      setAfterFile(null);
      setValidationError(null);
      onClose();
    }
  };

  const activeError = validationError ?? errorMessage;

  return (
    <AnimatePresence>
      {isOpen && parcel && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.2 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="custom-upload-modal-title"
            className="w-full max-w-2xl overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 bg-[#0F172A] px-5 py-3.5 text-white">
              <div>
                <h2
                  id="custom-upload-modal-title"
                  className="text-sm font-semibold"
                >
                  Upload Custom Before / After Imagery
                </h2>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-300">
                  <MapPin className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    Anchored to PostGIS parcel{" "}
                    <span className="font-mono font-semibold text-white">
                      {parcel.parcel_code}
                    </span>{" "}
                    ({parcel.name})
                  </span>
                </p>
              </div>
              <button
                type="button"
                disabled={isRunning}
                onClick={onClose}
                aria-label="Close custom upload modal"
                className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="space-y-4 p-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <ImageDropSlot
                  label="Before Image (Baseline)"
                  badge="IMAGE 1"
                  file={beforeFile}
                  previewUrl={beforePreview}
                  disabled={isRunning}
                  onSelectFile={handleSelectBefore}
                  onClear={() => setBeforeFile(null)}
                />
                <ImageDropSlot
                  label="After Image (Latest Capture)"
                  badge="IMAGE 2"
                  file={afterFile}
                  previewUrl={afterPreview}
                  disabled={isRunning}
                  onSelectFile={handleSelectAfter}
                  onClear={() => setAfterFile(null)}
                />
              </div>

              {activeError && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span className="leading-relaxed">{activeError}</span>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <button
                type="button"
                disabled={isRunning}
                onClick={onClose}
                className="rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!beforeFile || !afterFile || isRunning}
                onClick={() => void handleSubmit()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isRunning ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                    <span>Running Custom Audit...</span>
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 text-emerald-400" />
                    <span>Run Custom Audit</span>
                  </>
                )}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
