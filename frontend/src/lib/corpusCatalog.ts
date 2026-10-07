export interface StarterFactAnchor {
  id: string;
  label: string;
  val: string;
  page: number;
  bbox: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    page_width: number;
    page_height: number;
  };
  cell: string;
}

export interface StarterDocumentMeta {
  id: string;
  title: string;
  group: string;
  is_system_protected: boolean;
  targetPages: number[];
  facts: StarterFactAnchor[];
}

export const STARTER_DOCUMENTS: StarterDocumentMeta[] = [
  {
    id: '02-delhivery-annual-report-fy24-excerpt.pdf',
    title: 'Delhivery FY24 Annual Report',
    group: 'delhivery-financials',
    is_system_protected: true,
    targetPages: [15, 29, 32],
    facts: [
      {
        id: 'f_dlhv_ebitda',
        label: 'Adjusted EBITDA (FY24)',
        val: '126.6 Crore (1,266 M)',
        page: 15,
        bbox: { x1: 68.4, y1: 120.5, x2: 495.2, y2: 145.0, page_width: 595.32, page_height: 841.92 },
        cell: 'Financial Highlights, Line 4',
      },
      {
        id: 'f_dlhv_rev_ar',
        label: 'Total Income / Revenue',
        val: '8,141.5 Crore',
        page: 29,
        bbox: { x1: 72.0, y1: 310.0, x2: 520.0, y2: 332.0, page_width: 595.32, page_height: 841.92 },
        cell: 'Table 3.1, Line 1',
      },
    ],
  },
  {
    id: '03-delhivery-q4-fy24-earnings-presentation.pdf',
    title: 'Delhivery Q4 FY24 Earnings Deck',
    group: 'delhivery-financials',
    is_system_protected: true,
    targetPages: [6, 9, 13],
    facts: [
      {
        id: 'f_dlhv_ocr_clash',
        label: 'EBITDA OCR Dispute',
        val: '1,266 Million INR (OCR read 1,266 Crore)',
        page: 6,
        bbox: { x1: 110.2, y1: 215.0, x2: 510.8, y2: 245.5, page_width: 720.0, page_height: 540.0 },
        cell: 'Slide 6, Box B (Normalized Margin)',
      },
      {
        id: 'f_dlhv_rev_ppt',
        label: 'Q4 Service Revenue',
        val: '2,076 Crore',
        page: 9,
        bbox: { x1: 95.0, y1: 190.0, x2: 410.0, y2: 218.0, page_width: 720.0, page_height: 540.0 },
        cell: 'Slide 9, Segment Breakdown',
      },
    ],
  },
  {
    id: '01-delhivery-prospectus-2022-excerpt.pdf',
    title: 'Delhivery IPO Prospectus 2022',
    group: 'delhivery-financials',
    is_system_protected: true,
    targetPages: [3, 26, 34],
    facts: [
      {
        id: 'f_dlhv_hist_rev',
        label: 'FY21 Market Position',
        val: 'Market Leader (FY21)',
        page: 3,
        bbox: { x1: 65.0, y1: 420.0, x2: 530.0, y2: 445.0, page_width: 595.32, page_height: 841.92 },
        cell: 'Executive Overview, Para 4',
      },
    ],
  },
  {
    id: '01-india-economic-survey-2024-25-excerpt.pdf',
    title: 'India Economic Survey 2024-25',
    group: 'india-macroeconomy',
    is_system_protected: true,
    targetPages: [28, 46, 76],
    facts: [
      {
        id: 'f_ind_gdp_survey',
        label: 'Real GDP Growth (FY25)',
        val: '6.5%',
        page: 46,
        bbox: { x1: 90.0, y1: 180.0, x2: 380.0, y2: 215.0, page_width: 576.0, page_height: 792.0 },
        cell: 'Table 1.1, Baseline Projection',
      },
      {
        id: 'f_ind_cpi_survey',
        label: 'CPI Headline Inflation',
        val: '5.4%',
        page: 28,
        bbox: { x1: 130.0, y1: 435.0, x2: 240.0, y2: 465.0, page_width: 576.0, page_height: 792.0 },
        cell: 'Table 2.1, CPI Row',
      },
    ],
  },
  {
    id: '02-rbi-annual-report-2024-25-excerpt.pdf',
    title: 'RBI Annual Report 2024-25',
    group: 'india-macroeconomy',
    is_system_protected: true,
    targetPages: [35, 40, 42],
    facts: [
      {
        id: 'f_rbi_cpi',
        label: 'Headline CPI Inflation (FY24)',
        val: '5.4%',
        page: 35,
        bbox: { x1: 95.0, y1: 260.0, x2: 340.0, y2: 295.0, page_width: 612.0, page_height: 792.0 },
        cell: 'Box II.1, Macro Indicators',
      },
    ],
  },
  {
    id: '03-imf-india-2025-article-iv-excerpt.pdf',
    title: 'IMF India 2025 Article IV Report',
    group: 'india-macroeconomy',
    is_system_protected: true,
    targetPages: [5, 14, 17],
    facts: [
      {
        id: 'f_imf_gdp',
        label: 'Real GDP Growth Projection',
        val: '7.0%',
        page: 14,
        bbox: { x1: 85.0, y1: 220.0, x2: 350.0, y2: 255.0, page_width: 612.0, page_height: 792.0 },
        cell: 'Table 1, Executive Summary',
      },
    ],
  },
];

export function resolveDocIdFromCitation(docName: string): string {
  const lower = docName.toLowerCase();
  if (lower.includes('annual report') || (lower.includes('delhivery') && lower.includes('annual'))) {
    return '02-delhivery-annual-report-fy24-excerpt.pdf';
  }
  if (lower.includes('presentation') || lower.includes('q4') || lower.includes('deck')) {
    return '03-delhivery-q4-fy24-earnings-presentation.pdf';
  }
  if (lower.includes('economic') || lower.includes('survey')) {
    return '01-india-economic-survey-2024-25-excerpt.pdf';
  }
  if (lower.includes('rbi')) {
    return '02-rbi-annual-report-2024-25-excerpt.pdf';
  }
  if (lower.includes('imf')) {
    return '03-imf-india-2025-article-iv-excerpt.pdf';
  }
  if (lower.includes('prospectus')) {
    return '01-delhivery-prospectus-2022-excerpt.pdf';
  }
  return docName;
}

export interface BenchmarkCase {
  id: string;
  tag: string;
  title: string;
  query: string;
  factA: string;
  factB: string;
  expectedRelation: string;
  targetDocId: string;
  targetPage: number;
}

export function bboxArrayToHint(box?: number[] | null) {
  if (!box || box.length < 4) return null;
  return {
    x1: box[0],
    y1: box[1],
    x2: box[2],
    y2: box[3],
  };
}

export const BENCHMARK_CASES: BenchmarkCase[] = [
  {
    id: 'case_1_corroboration',
    tag: 'Case 1 · Corroboration',
    title: 'Macro Headline CPI (FY24)',
    query: 'What was headline CPI inflation in FY24 according to RBI and Economic Survey?',
    factA: 'gold_rbi_cpi_fy24',
    factB: 'gold_es_cpi_fy24',
    expectedRelation: 'CORROBORATED EXACT MATCH (5.4%)',
    targetDocId: '02-rbi-annual-report-2024-25-excerpt.pdf',
    targetPage: 35,
  },
  {
    id: 'case_2_contradiction',
    tag: 'Case 2 · Vintage Divergence',
    title: 'GDP Forecast: Economic Survey vs IMF',
    query: 'How does the IMF FY25 GDP projection compare with the Economic Survey baseline?',
    factA: 'gold_es_gdp_fy25',
    factB: 'gold_imf_gdp_fy25',
    expectedRelation: 'TEMPORAL VINTAGE REVISION (6.5% vs 7.0%)',
    targetDocId: '03-imf-india-2025-article-iv-excerpt.pdf',
    targetPage: 14,
  },
  {
    id: 'case_3_unit_scale',
    tag: 'Case 3 · Scale Normalization',
    title: 'Delhivery EBITDA: Crore vs Million',
    query: 'What was Delhivery FY24 EBITDA across the Annual Report and the Investor Deck?',
    factA: 'gold_dlhv_ebitda_ar',
    factB: 'gold_dlhv_ebitda_pres',
    expectedRelation: 'EQUIVALENT AFTER SCALE NORMALIZATION (₹126.6 Cr = ₹1,266 M)',
    targetDocId: '02-delhivery-annual-report-fy24-excerpt.pdf',
    targetPage: 15,
  },
  {
    id: 'case_4_extraction_failure',
    tag: 'Case 4 · OCR Dispute',
    title: 'Parser Collision (1,266 Cr vs 126.6 Cr)',
    query: 'Did Delhivery report 1,266 Crore or 126.6 Crore EBITDA in FY24?',
    factA: 'gold_dlhv_ebitda_ar',
    factB: 'gold_dlhv_ebitda_parser_conflict',
    expectedRelation: '10X OCR / UNIT COLLISION DETECTED',
    targetDocId: '03-delhivery-q4-fy24-earnings-presentation.pdf',
    targetPage: 6,
  },
];
