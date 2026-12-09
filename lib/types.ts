// Shared contract between the scraper (writes data/rfqs/latest.json) and the app.
export type Rfq = {
  solicitation: string;
  nsn: string;
  fsc: string;
  nomenclature: string;
  partNumber?: string;
  quantity?: number;
  unit?: string;
  issueDate: string; // YYYY-MM-DD
  returnByDate: string; // YYYY-MM-DD
  status?: string;
  prNumber?: string;
  techDocs?: boolean;
  setAside?: string;
  dibbsUrl: string;
};

// One row per solicitation: the thing a vendor actually quotes on.
// Written by scraper/build_dataset.py to data/dataset/solicitations.json.
export type Solicitation = {
  solicitation: string;
  solicitationType?: string; // Q, T or U
  rfqKind?: "automated" | "manual" | "other";
  issueDate: string; // YYYY-MM-DD
  firstSeenAt?: string; // YYYY-MM-DD: earliest day any of its lines was scraped
  isNew?: boolean; // firstSeenAt is the most recent issue date in the dataset
  returnByDate: string; // YYYY-MM-DD
  status: string;
  isOpen: boolean; // open status AND deadline not passed
  lineCount: number;
  totalQuantity: number;
  nsns: string[];
  partNumbers: string[];
  fscs: string[];
  fscNames: string[];
  nomenclature: string;
  firstArticle?: boolean;
  requirements?: string[]; // e.g. GOVERNMENT FIRST ARTIC, PRODUCTION LOT TESTING
  techDocs?: boolean;
  milSpec?: boolean;
  setAsideLabel?: string; // unrestricted, small_business, hubzone, sdvosb, wosb
  otherSolicitationsSameNsn?: number;
  dibbsUrl: string;
  pdfUrl?: string;
};

export type Feed = {
  solicitations: Solicitation[];
  source: "scraped" | "sample";
  asOf: string; // YYYY-MM-DD the dataset was built for
  days: string[]; // issue dates included
  latestDay?: string; // most recent issue date: what "new" means
  total?: number; // rows before any cap
};

// A vendor's saved "what can I supply" profile.
export type Profile = {
  keywords: string[];
  nsns: string[];
  fscs: string[];
};

// Why a solicitation matched, strongest first: exact NSN > whole FSC class > keyword.
export type MatchKind = "nsn" | "fsc" | "keyword";
export type MatchReason = { kind: MatchKind; label: string };
export type MatchResult = { matched: boolean; reasons: MatchReason[] };
export type MatchedSolicitation = Solicitation & { reasons: MatchReason[] };

// POST /api/match
export type MatchRequest = {
  nsns?: string[];
  fscs?: string[];
  keywords?: string[];
  text?: string; // raw paste from Excel/CSV; NSNs are pulled out of it
  openOnly?: boolean; // default true
};
export type MatchResponse = {
  matches: MatchedSolicitation[];
  invalid: string[];
  counts: {
    matched: number; // before the cap
    returned: number;
    nsn: number; // matches whose strongest reason is this kind
    fsc: number;
    keyword: number;
    profileNsns: number;
  };
};
