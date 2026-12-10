/**
 * @typedef {object} Citation
 * @property {string} id
 * @property {string} [document_id]
 * @property {number | null} [source_num]
 * @property {string} [filename]
 * @property {string | null} [sheet_name]
 * @property {number | null} [page]
 * @property {number | null} [page_num]
 * @property {string} [excerpt]
 * @property {string} [type]
 */

/**
 * @typedef {object} Answer
 * @property {string} [answer]
 * @property {string} [sql]
 * @property {string} [answer_summary]
 * @property {Citation[]} [sources]
 * @property {string} [error]
 */

/**
 * @typedef {object} CitationActions
 * @property {(documentId: string, filename?: string, page?: number | null) => void} [onPreview]
 * @property {(filename: string | undefined, page: number | null | undefined, excerpt: string) => void} [onTextPreview]
 * @property {(citation: Citation) => void} [onVisualPreview]
 */

/**
 * @typedef {object} TextPreview
 * @property {string} [filename]
 * @property {number | null} [page]
 * @property {string} [excerpt]
 */

/**
 * @typedef {object} PdfPreviewTarget
 * @property {string} documentId
 * @property {string} [filename]
 * @property {number | null} [page]
 */

export {};
