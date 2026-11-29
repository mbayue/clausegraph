import { Download, FileText } from "lucide-react";
import { SAMPLE_DOCX_PACKS } from "../samplePacks.ts";

export function SamplePacksList({ onDownloadClick }: { onDownloadClick?: () => void }) {
  return (
    <div className="grid grid-cols-1 @lg:grid-cols-2 divide-y @lg:divide-y-0 @lg:divide-x divide-[#DCE3EC] border-t border-[#DCE3EC] pt-5">
      {SAMPLE_DOCX_PACKS.map((pack, idx) => (
        <section
          key={pack.id}
          aria-labelledby={`sample-pack-${pack.id}`}
          className={idx === 0 ? "@lg:pr-7 pb-6 @lg:pb-0" : "@lg:pl-7 pt-6 @lg:pt-0"}
        >
          <div className="flex items-baseline justify-between gap-3">
            <h3
              id={`sample-pack-${pack.id}`}
              className="text-[14px] font-semibold text-[#0F172A] text-balance"
            >
              {pack.name}
            </h3>
            <a
              href={pack.zipHref}
              download={pack.zipFilename}
              onClick={onDownloadClick}
              className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#1D4ED8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              All (.zip)
            </a>
          </div>

          <p className="mt-1.5 text-[14px] text-[#475569] leading-relaxed max-w-[54ch]">
            {pack.summary}
          </p>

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
      ))}
    </div>
  );
}
