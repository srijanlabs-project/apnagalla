import type { ReportId } from './reports';

/**
 * R14 A2: a question in plain words (Hindi, Hinglish or English) → which report and which period.
 * Runs on the phone, offline. "aaj kitni bikri hui", "last month profit", "kis ka udhaar baaki hai".
 */
export type AskPreset = 'today' | 'yesterday' | 'week' | 'month' | 'lastMonth' | 'fy' | 'lastFy';

export interface AskAnswer {
  report: ReportId;
  preset: AskPreset | null;
}

const PERIODS: [AskPreset, RegExp][] = [
  ['yesterday', /(yesterday|kal ki|kal ka|kal ke|kal |कल)/],
  ['lastMonth', /(last month|pichhle mahine|pichle mahine|pichla mahina|पिछले महीने|पिछला महीना)/],
  ['lastFy', /(last year|pichhle saal|pichle saal|पिछले साल)/],
  ['today', /(today|aaj|आज)/],
  ['week', /(this week|is hafte|hafte|week|हफ्ते|सप्ताह)/],
  ['month', /(this month|is mahine|mahine|month|महीने|महीना)/],
  ['fy', /(this year|is saal|saal|year|साल|वर्ष)/],
];

/** First match wins, so the narrow questions come before the broad ones. */
const TOPICS: [ReportId, RegExp][] = [
  ['ageing', /(ageing|aging|how old|kitne din purana|पुराना उधार)/],
  ['receivables', /(udhaar|udhar|baaki|baki|owe|due from|receivable|outstanding|lena hai|उधार|बाकी|बकाया)/],
  ['supplierDues', /(supplier due|pay supplier|dena hai|supplier ko|सप्लायर)/],
  ['lowStock', /(low stock|khatam|reorder|order karna|kam stock|ख़त्म|खत्म|कम स्टॉक)/],
  ['expiry', /(expiry|expire|एक्सपायरी)/],
  ['slow', /(slow|not selling|nahi bik|नहीं बिक)/],
  ['items', /(top item|best sell|sabse zyada|zyada bik|which item|kaun sa item|सबसे ज़्यादा|सबसे ज्यादा)/],
  ['stock', /(stock value|stock|maal|स्टॉक|माल)/],
  ['pnl', /(net profit|profit and loss|p&l|pnl)/],
  ['profit', /(profit|margin|munafa|kamai|fayda|मुनाफ़ा|मुनाफा|कमाई|फायदा)/],
  ['expenses', /(expense|kharcha|kharch|खर्चा|खर्च)/],
  ['collections', /(collection|payment received|paise aaye|kitna aaya|jama|वसूली|जमा)/],
  ['cashFlow', /(cash flow|cash in hand|galla|गल्ला|नकद)/],
  ['gstr3b', /(gst|tax|जीएसटी|टैक्स)/],
  ['salesByCustomer', /(customer wise|by customer|kis customer|किस ग्राहक)/],
  ['staff', /(staff|employee|salesman|कर्मचारी)/],
  ['sales', /(sale|sold|bikri|bikri|becha|bika|dhanda|business|बिक्री|बेचा|बिका|धंधा)/],
];

export function askQuestion(q: string): AskAnswer | null {
  const s = ` ${q.toLowerCase().replace(/[?!.,]/g, ' ').replace(/ +/g, ' ')} `;
  const topic = TOPICS.find(([, re]) => re.test(s));
  if (!topic) return null;
  const period = PERIODS.find(([, re]) => re.test(s));
  return { report: topic[0], preset: period ? period[0] : null };
}
