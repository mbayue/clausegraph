import { parseContractBundle, type RawDocumentInput } from "./parser.ts";
import type { ContractBundle } from "./types.ts";

export const ACME_RAW_DOCS: RawDocumentInput[] = [
  {
    id: "MSA",
    filename: "01-acme-msa.md",
    docType: "MSA",
    precedence: 1,
    content: `# Master Services Agreement
Doc-ID: MSA
Precedence: 1
Parties: Acme Cloud Inc. (Provider); Northstar Retail LLC (Customer)

## 1.1 Key Definitions
"Affiliate" means any corporate entity directly owned more than fifty percent (50%) by Customer.
"Confidential Information" means any non-public technical or commercial data disclosed by either party.

## 4.2 Limitation of Liability
Except as expressly provided herein, Provider's total aggregate liability under this Agreement shall not exceed $100,000 in fees paid during the preceding twelve (12) months.

## 6.1 Mutual Indemnification
Provider shall defend and indemnify Customer and any Affiliate from third-party IP infringement claims, subject to the liability cap in Section 4.2 and the claim notice procedure in Section 8.4.

## 7.1 Security Incident Notice
Provider shall notify Customer in writing within 72 hours of confirming any unauthorized security incident or data breach involving Customer data.

## 9.1 Dispute Resolution
Any dispute arising out of or relating to this Agreement shall be resolved exclusively by binding arbitration administered in the State of Delaware.
`,
  },
  {
    id: "SOW-2026",
    filename: "02-sow-2026.md",
    docType: "SOW",
    precedence: 2,
    content: `# Statement of Work — 2026 Platform Rollout
Doc-ID: SOW-2026
Precedence: 2

## 2.3 Enterprise SLA Remedies
Service credit remedies under this SOW are Customer's sole remedy except in the event of a "Super-Cap Claim" arising from gross negligence.

## 5.1 Forum & Litigation Venue
Each party waives arbitration and submits to the exclusive litigation jurisdiction of the courts for any dispute arising under this Statement of Work.
`,
  },
  {
    id: "DPA",
    filename: "03-data-processing-addendum.md",
    docType: "DPA",
    precedence: 2,
    content: `# Data Processing Addendum
Doc-ID: DPA
Precedence: 2

## 3.2 Personal Data Breach Notification
Processor shall notify Controller of any confirmed personal data breach or security incident without undue delay and no later than 24 hours after discovery.
`,
  },
  {
    id: "ADD1",
    filename: "04-addendum-1.md",
    docType: "ADDENDUM",
    precedence: 3,
    content: `# Enterprise Order Addendum 1
Doc-ID: ADD1
Precedence: 3

## 2.1 Expanded Affiliate Scope
This Addendum amends the definition of "Affiliate". "Affiliate" means any entity controlled by, controlling, or under common control with Customer, including any third-party franchisee, reseller, or managed contractor.

## 3.1 Uncapped Enterprise Exposure
Notwithstanding any fee-based limitation, Provider assumes unlimited liability for any data loss or service disruption occurring during peak Q4 retail operations.
`,
  },
];

export const FOUNDER_RAW_DOCS: RawDocumentInput[] = [
  {
    id: "OFFER",
    filename: "01-offer-letter.md",
    docType: "OFFER",
    precedence: 1,
    content: `# Executive Offer Letter
Doc-ID: OFFER
Precedence: 1
Parties: Nebula Labs Inc. (Company); Alex Rivera (Founder)

## 1.1 Definitions
"Company Business" means enterprise developer observability software developed by Company as of the Start Date.

## 4.1 Prior Inventions Carve-Out
Founder retains sole ownership of all open-source tools listed on Exhibit A that are excluded from Company assignment.

## 5.1 At-Will Termination Notice
Either party may terminate employment by providing 14 days prior written notice to the other party.
`,
  },
  {
    id: "PIIA",
    filename: "02-piia.md",
    docType: "PIIA",
    precedence: 2,
    content: `# Proprietary Information & Inventions Agreement
Doc-ID: PIIA
Precedence: 2

## 2.2 Invention Assignment
Employee hereby assigns to Company all inventions relating to Company Business, subject to Section 4.1 of OFFER and the licensing schedule in Section 6.3 of OFFER.

## 4.1 Resignation Notice Period
Employee agrees to provide at least 60 days prior written notice before resigning from any engineering leadership role.
`,
  },
  {
    id: "EQUITY",
    filename: "03-equity-grant.md",
    docType: "EQUITY",
    precedence: 3,
    content: `# Founder Equity Grant Agreement
Doc-ID: EQUITY
Precedence: 3

## 2.1 Double-Trigger Acceleration
One hundred percent (100%) of unvested shares shall accelerate if Founder resigns for "Good Reason" within twelve (12) months of an acquisition.

## 3.1 Broadened Business Scope
This Grant amends the definition of "Company Business". "Company Business" means any software, AI model, or developer tooling contemplated by Company or its investors in any current or future business plan.
`,
  },
];

export interface DemoBundleDefinition {
  id: string;
  name: string;
  tagline: string;
  rawDocs: RawDocumentInput[];
  build: () => ContractBundle;
}

export const DEMO_BUNDLES: DemoBundleDefinition[] = [
  {
    id: "acme-enterprise",
    name: "Acme Cloud Enterprise Deal",
    tagline: "MSA + SOW + DPA + Addendum 1 · 4 tiers · All 5 Trap Categories",
    rawDocs: ACME_RAW_DOCS,
    build: () =>
      parseContractBundle(ACME_RAW_DOCS, {
        id: "acme-enterprise",
        name: "Acme Cloud Enterprise Deal",
        description:
          "4-document B2B SaaS deal (MSA, SOW-2026, DPA, Addendum 1) with hidden multi-hop definition overrides, uncapped liability clash, 24h vs 72h breach notice conflict, dangling citation, and arbitration/litigation clash.",
      }),
  },
  {
    id: "founder-offer-pack",
    name: "Founder Offer & IP Pack",
    tagline: "Offer Letter + PIIA + Equity Grant · Everyday fine-print traps",
    rawDocs: FOUNDER_RAW_DOCS,
    build: () =>
      parseContractBundle(FOUNDER_RAW_DOCS, {
        id: "founder-offer-pack",
        name: "Founder Offer & IP Pack",
        description:
          "3-document employment & equity pack (Offer Letter, PIIA, Equity Grant) with a shadow IP scope expansion, 14d vs 60d notice clash, dangling citation, and undefined Good Reason trigger.",
      }),
  },
];
