import { Handle, Position, type NodeProps } from "@xyflow/react";
import type {
  ClauseFlowNodeData,
  MissingFlowNodeData,
  TermFlowNodeData,
  TierHeaderNodeData,
} from "../graphLayout.ts";

export function TierHeaderNode({ data }: NodeProps) {
  const d = data as TierHeaderNodeData;
  return (
    <div className="w-[248px] pb-2 border-b border-[#CBD5E1]">
      <div className="text-[13px] font-semibold text-[#0F172A] tracking-tight">
        {d.label}
      </div>
      <div className="text-[13px] text-[#475569]">{d.sublabel}</div>
    </div>
  );
}

export function ClauseFlowNode({ data }: NodeProps) {
  const d = data as ClauseFlowNodeData;
  const { clause, highlighted, dimmed, selected, trapSeverity } = d;

  const accentBorder = highlighted
    ? "border-[#DC2626] ring-2 ring-[#DC2626]/20 shadow-md"
    : selected
      ? "border-[#1D4ED8] ring-2 ring-[#1D4ED8]/20 shadow-sm"
      : "border-[#DCE3EC] hover:border-[#94A3B8]";

  const leftStrip =
    trapSeverity === "CRITICAL"
      ? "border-l-[3px] border-l-[#DC2626]"
      : trapSeverity === "HIGH"
        ? "border-l-[3px] border-l-[#B45309]"
        : trapSeverity === "MEDIUM"
          ? "border-l-[3px] border-l-[#1D4ED8]"
          : "";

  const metaParts: string[] = [];
  if (clause.capAmount != null) {
    metaParts.push(
      clause.capAmount === 0
        ? "Uncapped ($0)"
        : `Cap $${clause.capAmount.toLocaleString("en-US")}`
    );
  }
  if (clause.noticeDays != null) {
    metaParts.push(`${clause.noticeDays}d notice`);
  }
  if (clause.governingLaw) {
    metaParts.push(clause.governingLaw.replace("State of ", ""));
  }

  return (
    <div
      className={`w-[248px] rounded-lg border bg-white px-3.5 py-3 smooth-interactive cursor-pointer ${accentBorder} ${leftStrip} ${
        dimmed ? "opacity-25" : "opacity-100"
      }`}
    >
      <Handle type="target" position={Position.Left} className="!bg-[#64748B] !w-2 !h-2" />
      <Handle type="source" position={Position.Right} className="!bg-[#64748B] !w-2 !h-2" />

      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono-code text-[13px] font-semibold text-[#0F172A]">
          {clause.id}
        </span>
        {trapSeverity && (
          <span
            className={`text-[13px] font-medium ${
              trapSeverity === "CRITICAL"
                ? "text-[#B91C1C]"
                : trapSeverity === "HIGH"
                  ? "text-[#B45309]"
                  : "text-[#1D4ED8]"
            }`}
          >
            {trapSeverity === "CRITICAL"
              ? "Critical"
              : trapSeverity === "HIGH"
                ? "High"
                : "Medium"}
          </span>
        )}
      </div>

      <div className="mt-1 text-[14px] font-medium text-[#0F172A] leading-snug line-clamp-2">
        {clause.title}
      </div>

      {metaParts.length > 0 && (
        <div className="mt-1.5 text-[13px] text-[#475569] truncate">
          {metaParts.join(" · ")}
        </div>
      )}
    </div>
  );
}

export function TermFlowNode({ data }: NodeProps) {
  const d = data as TermFlowNodeData;
  const { term, undefinedRisk, amended, highlighted, dimmed } = d;

  return (
    <div
      className={`w-[232px] rounded-lg border px-3.5 py-2.5 smooth-interactive ${
        highlighted
          ? "border-[#DC2626] ring-2 ring-[#DC2626]/20 bg-white"
          : undefinedRisk
            ? "border-dashed border-[#B45309] bg-[#FFFDF7]"
            : "border-[#CBD5E1] bg-[#EFF3F8]"
      } ${dimmed ? "opacity-25" : "opacity-100"}`}
    >
      <Handle type="target" position={Position.Left} className="!bg-[#B45309] !w-2 !h-2" />
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="text-[#475569]">Defined term</span>
        {undefinedRisk ? (
          <span className="font-semibold text-[#B45309]">Undefined</span>
        ) : amended ? (
          <span className="font-semibold text-[#B91C1C]">Amended</span>
        ) : null}
      </div>
      <div className="mt-0.5 text-[14px] font-semibold text-[#0F172A]">
        “{term.name}”
      </div>
    </div>
  );
}

export function MissingFlowNode({ data }: NodeProps) {
  const d = data as MissingFlowNodeData;
  const { missing, highlighted, dimmed } = d;

  return (
    <div
      className={`w-[232px] rounded-lg border-2 border-dashed px-3.5 py-2.5 bg-[#FEF2F2] smooth-interactive ${
        highlighted ? "border-[#DC2626] ring-2 ring-[#DC2626]/25" : "border-[#DC2626]/65"
      } ${dimmed ? "opacity-25" : "opacity-100"}`}
    >
      <Handle type="target" position={Position.Left} className="!bg-[#DC2626] !w-2 !h-2" />
      <div className="text-[13px] font-medium text-[#B91C1C]">Missing section</div>
      <div className="mt-0.5 font-mono-code text-[14px] font-semibold text-[#991B1B]">
        {missing.docHint ? `${missing.docHint} ` : ""}Section {missing.sectionId}
      </div>
    </div>
  );
}
