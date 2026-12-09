export interface Citation {
  id: string;
  document_id?: string;
  source_num?: number | null;
  filename?: string;
  sheet_name?: string | null;
  page?: number | null;
  page_num?: number | null;
  excerpt?: string;
  type?: string;
}

export interface Answer {
  answer?: string;
  sql?: string;
  answer_summary?: string;
  sources?: Citation[];
  error?: string;
}

export interface CitationActions {
  onPreview?: (documentId: string, filename?: string, page?: number | null) => void;
  onTextPreview?: (filename: string | undefined, page: number | null | undefined, excerpt: string) => void;
  onVisualPreview?: (citation: Citation) => void;
}

export interface TextPreview {
  filename?: string;
  page?: number | null;
  excerpt?: string;
}

export interface PdfPreviewTarget {
  documentId: string;
  filename?: string;
  page?: number | null;
}
