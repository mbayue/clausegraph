import { Download, FileText, Play } from "lucide-react";
import { SAMPLE_DOCX_PACKS, type SampleDocxPack } from "../samplePacks.ts";

interface SamplePacksListProps {
  onDownloadClick?: () => void;
  onLoadPack?: (pack: SampleDocxPack) => void;
  loadingPackId?: string | null;
  disabled?: boolean;
}

export function SamplePacksList({
  onDownloadClick,
  onLoadPack,
  loadingPackId = null,
  disabled = false,
}: SamplePacksListProps) {
  const isAnyLoading = Boolean(loadingPackId) || disabled;

  return (
    <div className="grid grid-cols-1 @lg:grid-cols-2 divide-y @lg:divide-y-0 @lg:divide-x divide-[#DCE3EC] border-t border-[#DCE3EC] pt-5">
      {SAMPLE_DOCX_PACKS.map((pack, idx) => {
        const isThisLoading = loadingPackId === pack.id;
        return (
          <section
            key={pack.id}
            aria-labelledby={`sample-pack-${pack.id}`}
            className={idx === 0 ? "@lg:pr-7 pb-6 @lg:pb-0" : "@lg:pl-7 pt-6 @lg:pt-0"}
          >
            <h3
              id={`sample-pack-${pack.id}`}
              className="text-[14px] font-semibold text-[#0F172A] text-balance"
            >
              {pack.name}
            </h3>

            <p className="mt-1.5 text-[14px] text-[#475569] leading-relaxed max-w-[54ch]">
              {pack.summary}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-3">
              {onLoadPack && (
                <button
                  type="button"
                  onClick={() => onLoadPack(pack)}
                  disabled={isAnyLoading}
                  aria-busy={isThisLoading}
                  className="inline-flex items-center gap-1.5 text-[13px] font-semibold px-3 py-1.5 rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 focus-visible:ring-offset-1 smooth-interactive cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  {isThisLoading ? "Loading…" : "Load in workbench"}
                  <span className="sr-only">: {pack.name}</span>
                </button>
              )}
              <a
                href={pack.zipHref}
                download={pack.zipFilename}
                onClick={onDownloadClick}
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#1D4ED8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download .zip
                <span className="sr-only">: {pack.name}</span>
              </a>
            </div>

            <ul className="mt-3.5 divide-y divide-[#EFF3F8] border-t border-[#EFF3F8]">
              {pack.files.map((file) => (
                <li key={file.name}>
                  <a
                    href={file.href}
                    download={file.name}
                    onClick={onDownloadClick}
                    className="py-2 flex items-center justify-between gap-3 text-[13px] text-[#0F172A] hover:text-[#1D4ED8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded transition-[color] duration-150"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FileText
                        className="w-3.5 h-3.5 text-[#475569] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate font-medium">{file.label}</span>
                    </span>
                    <span className="font-mono-code text-[13px] text-[#475569] shrink-0">
                      .docx
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
