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
};

// A vendor's saved "what can I supply" profile.
export type Profile = {
  keywords: string[];
  nsns: string[];
  fscs: string[];
};
