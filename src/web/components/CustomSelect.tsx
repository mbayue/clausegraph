import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface CustomSelectOption {
  value: string;
  label: string;
  shortLabel?: string;
  hint?: string;
}

interface CustomSelectProps {
  id?: string;
  name?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  value: string;
  placeholder?: string;
  options: CustomSelectOption[];
  onChange: (value: string) => void;
  placement?: "bottom" | "top";
  align?: "left" | "right";
  tone?: "light" | "dark";
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  minWidth: number;
  maxWidth: number;
  maxHeight: number;
}

export function CustomSelect({
  id,
  name,
  ariaLabel,
  ariaLabelledBy,
  value,
  placeholder = "Select…",
  options,
  onChange,
  placement = "bottom",
  align = "left",
  tone = "light",
  className = "",
  buttonClassName = "",
  menuClassName = "",
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(() =>
    Math.max(
      0,
      options.findIndex((o) => o.value === value)
    )
  );
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const generatedId = useId();
  const baseId = id || `custom-select-${generatedId}`;
  const listboxId = `${baseId}-listbox`;

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null;
  const displayLabel = selectedOption
    ? (selectedOption.shortLabel ?? selectedOption.label)
    : placeholder;

  const safeActiveIndex =
    options.length > 0
      ? Math.max(0, Math.min(activeIndex, options.length - 1))
      : -1;

  useEffect(() => {
    if (options.length === 0 && open) {
      setOpen(false);
    }
  }, [options.length, open]);

  const updateCoords = () => {
    if (!buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const gap = 6;
    const margin = 12;
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - margin - gap);
    const spaceAbove = Math.max(0, rect.top - margin - gap);

    const effectivePlacement =
      placement === "top"
        ? spaceAbove < 140 && spaceBelow > spaceAbove
          ? "bottom"
          : "top"
        : spaceBelow < 180 && spaceAbove > spaceBelow
          ? "top"
          : "bottom";

    const maxHeight = Math.min(
      256,
      Math.max(110, effectivePlacement === "top" ? spaceAbove : spaceBelow)
    );

    const maxAllowedWidth = Math.max(120, window.innerWidth - margin * 2);
    const measuredWidth = listRef.current?.offsetWidth ?? Math.max(Math.round(rect.width), 240);
    const clampedMenuWidth = Math.min(measuredWidth, maxAllowedWidth);

    const next: MenuCoords = {
      minWidth: Math.min(Math.round(rect.width), maxAllowedWidth),
      maxWidth: maxAllowedWidth,
      maxHeight,
    };

    if (effectivePlacement === "top") {
      next.bottom = Math.round(window.innerHeight - rect.top + gap);
    } else {
      next.top = Math.round(rect.bottom + gap);
    }

    if (align === "right") {
      next.right = Math.max(
        margin,
        Math.min(
          Math.round(window.innerWidth - rect.right),
          window.innerWidth - margin - clampedMenuWidth
        )
      );
    } else {
      next.left = Math.max(
        margin,
        Math.min(Math.round(rect.left), window.innerWidth - margin - clampedMenuWidth)
      );
    }

    setCoords((prev) =>
      prev &&
      prev.top === next.top &&
      prev.bottom === next.bottom &&
      prev.left === next.left &&
      prev.right === next.right &&
      prev.minWidth === next.minWidth &&
      prev.maxWidth === next.maxWidth &&
      prev.maxHeight === next.maxHeight
        ? prev
        : next
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updateCoords();
    const onRelayout = () => updateCoords();
    window.addEventListener("resize", onRelayout);
    window.addEventListener("scroll", onRelayout, true);
    return () => {
      window.removeEventListener("resize", onRelayout);
      window.removeEventListener("scroll", onRelayout, true);
    };
  }, [open, placement, align, options.length]);

  useLayoutEffect(() => {
    if (!open || !coords || !listRef.current) return;
    updateCoords();
  }, [open, coords !== null]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !rootRef.current?.contains(target) &&
        !listRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open || safeActiveIndex < 0) return;
    const optEl = listRef.current?.querySelector<HTMLElement>(
      `#${CSS.escape(`${baseId}-opt-${safeActiveIndex}`)}`
    );
    optEl?.scrollIntoView({ block: "nearest" });
  }, [open, safeActiveIndex, baseId]);

  const openMenu = () => {
    if (options.length === 0) return;
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  };

  const commitOption = (opt: CustomSelectOption) => {
    onChange(opt.value);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (options.length === 0) return;

    if (!open) {
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Enter" ||
        e.key === " "
      ) {
        e.preventDefault();
        openMenu();
      }
      return;
    }

    const base = safeActiveIndex >= 0 ? safeActiveIndex : 0;
    switch (e.key) {
      case "Escape": {
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopImmediatePropagation?.();
        setOpen(false);
        break;
      }
      case "ArrowDown": {
        e.preventDefault();
        setActiveIndex((base + 1) % options.length);
        break;
      }
      case "ArrowUp": {
        e.preventDefault();
        setActiveIndex((base - 1 + options.length) % options.length);
        break;
      }
      case "Home": {
        e.preventDefault();
        setActiveIndex(0);
        break;
      }
      case "End": {
        e.preventDefault();
        setActiveIndex(options.length - 1);
        break;
      }
      case "Enter":
      case " ": {
        e.preventDefault();
        const chosen = options[base];
        if (chosen) commitOption(chosen);
        break;
      }
      case "Tab": {
        setOpen(false);
        break;
      }
    }
  };

  const isDark = tone === "dark";
  const defaultTriggerColors = isDark
    ? "bg-[#1E293B] border-[#334155] text-[#F8FAFC] hover:bg-[#334155]/70 focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
    : "bg-white border-[#CBD5E1] text-[#0F172A] hover:bg-[#EFF3F8] focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]";

  const menuSurface = isDark
    ? "bg-[#0F172A] border-[#334155] text-[#F8FAFC] shadow-xl"
    : "bg-white border-[#DCE3EC] text-[#0F172A] shadow-lg";

  const portalMenu =
    open && options.length > 0 && coords
      ? createPortal(
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            onMouseDown={(e) => e.preventDefault()}
            style={{
              position: "fixed",
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              right: coords.right,
              minWidth: coords.minWidth,
              maxWidth: coords.maxWidth,
              maxHeight: coords.maxHeight,
              zIndex: 100,
            }}
            className={`rounded-lg border py-1 overflow-y-auto overscroll-contain ${menuSurface} ${menuClassName}`}
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === safeActiveIndex;
              const rowClass = isDark
                ? isHighlighted
                  ? "bg-[#1E293B] text-[#60A5FA]"
                  : isSelected
                    ? "text-[#F8FAFC] bg-[#1E293B]/50"
                    : "text-[#CBD5E1] hover:bg-[#1E293B]"
                : isHighlighted
                  ? "bg-[#EFF6FF] text-[#1D4ED8]"
                  : isSelected
                    ? "bg-[#F6F8FA] text-[#0F172A]"
                    : "text-[#0F172A] hover:bg-[#F6F8FA]";

              return (
                <li
                  key={opt.value}
                  id={`${baseId}-opt-${idx}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => commitOption(opt)}
                  className={`px-3 py-2 text-[13px] flex items-center justify-between gap-3 cursor-pointer select-none ${rowClass}`}
                >
                  <div className="min-w-0 flex items-baseline gap-2">
                    <span className="truncate font-medium">{opt.label}</span>
                    {opt.hint && (
                      <span
                        className={`text-[13px] shrink-0 ${
                          isDark ? "text-[#94A3B8]" : "text-[#475569]"
                        }`}
                      >
                        {opt.hint}
                      </span>
                    )}
                  </div>
                  {isSelected && (
                    <Check
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isDark ? "text-[#60A5FA]" : "text-[#1D4ED8]"
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </li>
              );
            })}
          </ul>,
          document.body
        )
      : null;

  return (
    <div ref={rootRef} className={`relative ${className}`} data-name={name}>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        role="combobox"
        disabled={options.length === 0}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={
          open && safeActiveIndex >= 0 ? `${baseId}-opt-${safeActiveIndex}` : undefined
        }
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className={`inline-flex items-center justify-between gap-2 rounded-md border text-[13px] font-medium focus-visible:outline-none smooth-interactive cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${defaultTriggerColors} ${buttonClassName}`}
      >
        <span
          className={`truncate ${!selectedOption && !isDark ? "text-[#475569]" : ""}`}
        >
          {displayLabel}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 opacity-75 transition-transform duration-150 motion-reduce:transition-none ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {portalMenu}
    </div>
  );
}
