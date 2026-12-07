export type GeoImportSheet = {
  name: string;
  rows: Array<{ row: number; cells: string[] }>;
};

export type GeoImportAnalyzeRequest = {
  filename: string;
  sheets: GeoImportSheet[];
};

export type GeoImportEvidence = {
  sheet: string;
  row: number;
  column: number;
  value: string;
};

export type GeoImportProject = {
  brand: string;
  description: string;
  articleUrls: string[];
  keywords: string[];
  questions: string[];
  evidence: GeoImportEvidence[];
  warnings: string[];
};

export type GeoImportTraceStep = {
  step: number;
  tool: string;
  summary: string;
};

export type GeoImportAnalyzeResponse = {
  projects: GeoImportProject[];
  trace: GeoImportTraceStep[];
  model: string;
};
