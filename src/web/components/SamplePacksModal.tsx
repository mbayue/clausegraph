import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { SampleDocxPack } from "../samplePacks.ts";
import { SamplePacksList } from "./SamplePacksList.tsx";

interface SamplePacksModalProps {
  open: boolean;
  fallbackFocusTarget?: () => HTMLElement | null;
  onLoadPack?: (pack: SampleDocxPack) => void;
  loadingPackId?: string | null;
  disabled?: boolean;
  error?: string | null;
  onClose: () => void;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");
  return Array.from(container.querySelectorAll<HTMLElement>(selector));
}

export function SamplePacksModal({
  open,
  fallbackFocusTarget,
  onLoadPack,
  loadingPackId = null,
  disabled = false,
  error = null,
  onClose,
}: SamplePacksModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const fallbackFocusTargetRef = useRef(fallbackFocusTarget);
  fallbackFocusTargetRef.current = fallbackFocusTarget;

  useEffect(() => {
    if (!open) {
      if (!wasOpenRef.current) return;
      wasOpenRef.current = false;
      const targetResolver = fallbackFocusTargetRef.current;
      const rafId = window.requestAnimationFrame(() => {
        const target = previousFocusRef.current?.isConnected
          ? previousFocusRef.current
          : targetResolver?.() ?? null;
        target?.focus();
        previousFocusRef.current = null;
      });
      return () => {
        window.cancelAnimationFrame(rafId);
      };
    }
    wasOpenRef.current = true;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const rafId = window.requestAnimationFrame(() => {
      if (!dialogRef.current) return;
      getFocusableElements(dialogRef.current)[0]?.focus();
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (!active || !focusables.includes(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sample-packs-title"
        className="@container w-full max-w-3xl max-h-[85vh] overflow-y-auto overscroll-contain rounded-xl border border-[#DCE3EC] bg-white shadow-xl p-6"
      >
        <div className="flex items-start justify-between gap-4 pb-4">
          <div>
            <h2
              id="sample-packs-title"
              className="text-[16px] font-semibold tracking-[-0.02em] text-[#0F172A] text-balance"
            >
              Sample Word contract bundles
            </h2>
            <p className="mt-1 text-[14px] text-[#475569] leading-relaxed max-w-[60ch]">
              Load a sample bundle straight into the workbench with one click, or
              download individual .docx files or a .zip archive to test
              drag-and-drop.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sample bundles"
            className="p-1.5 rounded-md text-[#475569] hover:text-[#0F172A] hover:bg-[#F6F8FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="mb-4 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#B91C1C]"
          >
            {error}
          </div>
        )}

        <SamplePacksList
          onLoadPack={onLoadPack}
          loadingPackId={loadingPackId}
          disabled={disabled}
        />
      </div>
    </div>
  );
}
