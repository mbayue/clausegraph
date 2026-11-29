export interface SampleDocxFile {
  name: string;
  label: string;
  href: string;
}

export interface SampleDocxPack {
  id: string;
  name: string;
  summary: string;
  zipFilename: string;
  zipHref: string;
  files: SampleDocxFile[];
}

const baseUrl = import.meta.env.BASE_URL || "/";

function sampleHref(relativePath: string): string {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return `${normalizedBase}samples/${relativePath}`;
}

export const SAMPLE_DOCX_PACKS: SampleDocxPack[] = [
  {
    id: "acme-enterprise",
    name: "Acme Cloud Enterprise Deal",
    summary:
      "Four Word documents across four precedence tiers revealing shadow term overrides, liability and breach-notice clashes, a missing citation, and an unlinked venue conflict.",
    zipFilename: "acme-enterprise-docx.zip",
    zipHref: sampleHref("acme-enterprise-docx.zip"),
    files: [
      {
        name: "01-acme-msa.docx",
        label: "Master Services Agreement (Tier 1)",
        href: sampleHref("acme-enterprise/01-acme-msa.docx"),
      },
      {
        name: "02-sow-2026.docx",
        label: "Statement of Work 2026 (Tier 2)",
        href: sampleHref("acme-enterprise/02-sow-2026.docx"),
      },
      {
        name: "03-data-processing-addendum.docx",
        label: "Data Processing Addendum (Tier 2)",
        href: sampleHref("acme-enterprise/03-data-processing-addendum.docx"),
      },
      {
        name: "04-addendum-1.docx",
        label: "Enterprise Order Addendum 1 (Tier 3)",
        href: sampleHref("acme-enterprise/04-addendum-1.docx"),
      },
    ],
  },
  {
    id: "founder-offer",
    name: "Founder Offer & IP Pack",
    summary:
      "Three employment and equity Word documents surfacing expanded IP scope, a 14-day versus 60-day notice clash, a dangling reference, and an undefined Good Reason trigger.",
    zipFilename: "founder-offer-docx.zip",
    zipHref: sampleHref("founder-offer-docx.zip"),
    files: [
      {
        name: "01-offer-letter.docx",
        label: "Executive Offer Letter (Tier 1)",
        href: sampleHref("founder-offer/01-offer-letter.docx"),
      },
      {
        name: "02-piia.docx",
        label: "Proprietary Information & Inventions (Tier 2)",
        href: sampleHref("founder-offer/02-piia.docx"),
      },
      {
        name: "03-equity-grant.docx",
        label: "Founder Equity Grant (Tier 3)",
        href: sampleHref("founder-offer/03-equity-grant.docx"),
      },
    ],
  },
];
