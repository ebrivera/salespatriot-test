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

export type RfqFeed = {
  rfqs: Rfq[];
  source: "scraped" | "sample";
  updatedAt: string; // ISO timestamp
};

// A vendor's saved "what can I supply" profile.
export type Profile = {
  keywords: string[];
  nsns: string[];
  fscs: string[];
};
