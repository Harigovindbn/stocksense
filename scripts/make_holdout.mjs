// HELD-OUT dataset. Written AFTER the engine was frozen (see eval/FROZEN.json)
// and evaluated exactly once (eval/holdout_first_run.json).
//
// It is deliberately different from the dev store, to test whether rules
// tuned on one shop carry over to another:
//   - a different kind of shop (pharmacy and personal care in Abu Dhabi), 40 products
//   - a different seed and date range; the file ends mid-week (partial week must be dropped)
//   - noisier sales and more slow, lumpy items
//   - patterns the dev data never had: sudden permanent level shifts (a competitor
//     opens, a rival delists a brand), a product discontinued mid-way, a winter
//     flu season, launches with under a year of history, and heavier promotions
//
//   node scripts/make_holdout.mjs -> data/holdout_sales.csv, data/holdout_products.csv

import { writeFileSync } from 'node:fs';
import { dayFromYMD } from '../src/dates.js';
import { salesCSV, productsCSV } from './synth.mjs';

const START = dayFromYMD(2024, 3, 4);
const END = dayFromYMD(2026, 11, 25); // a Wednesday
const SEED = 977311;

const W = (mult) => ({ type: 'winter', mult });
const H = (mult) => ({ type: 'hot', mult });
const S = (mult) => ({ type: 'summer', mult });
const R = (mult) => ({ type: 'ramadan', mult });
const shift = (y, m, d, mult) => ({ type: 'level_shift', from: dayFromYMD(y, m, d), mult });

export const PRODUCTS = [
  { sku: 'PH-101', name: 'Paracetamol 500 mg x 24', category: 'Medicines', base: 14, trendPerYear: 1.02, effects: [W(1.6), S(0.8)], k: 6, lead: 7, cost: 6.5, pack: 20, coverWeeks: 1.5 },
  { sku: 'PH-102', name: 'Ibuprofen 400 mg x 20', category: 'Medicines', base: 7, trendPerYear: 1.0, effects: [W(1.3), S(0.85)], k: 5, lead: 7, cost: 9.0, pack: 20, coverWeeks: 3 },
  { sku: 'PH-103', name: 'Cold and flu sachets x 10', category: 'Medicines', base: 3, trendPerYear: 1.0, effects: [W(3.2), H(0.5)], k: 3, lead: 14, cost: 18.0, pack: 12, coverWeeks: 2 },
  { sku: 'PH-104', name: 'Cough syrup 100 ml', category: 'Medicines', base: 2.5, trendPerYear: 1.05, effects: [W(2.6), H(0.6)], k: 3, lead: 14, cost: 16.5, pack: 12, coverWeeks: 4 },
  { sku: 'PH-105', name: 'Antihistamine x 10', category: 'Medicines', base: 3.5, trendPerYear: 1.08, effects: [{ type: 'hot', mult: 1.4 }, W(1.2)], k: 4, lead: 14, cost: 21.0, pack: 10, coverWeeks: 2.5 },
  { sku: 'PH-106', name: 'Antacid tablets x 24', category: 'Medicines', base: 4, trendPerYear: 1.0, effects: [R(1.7), { type: 'eid', mult: 1.8 }], k: 4, lead: 14, cost: 12.0, pack: 12, coverWeeks: 3 },
  { sku: 'PH-107', name: 'Oral rehydration salts x 10', category: 'Medicines', base: 1.5, trendPerYear: 1.0, effects: [H(2.2)], k: 2, lead: 21, cost: 14.0, pack: 20, coverWeeks: 6 },
  { sku: 'PH-108', name: 'Vitamin D3 1000 IU', category: 'Supplements', base: 5, trendPerYear: 1.25, effects: [], k: 4, lead: 21, cost: 29.0, pack: 12, coverWeeks: 2.2 },
  { sku: 'PH-109', name: 'Multivitamin x 30', category: 'Supplements', base: 3, trendPerYear: 0.85, effects: [{ type: 'year_end', mult: 1.3 }], k: 4, lead: 21, cost: 45.0, pack: 6, coverWeeks: 9 },
  { sku: 'PH-110', name: 'Omega-3 x 60', category: 'Supplements', base: 2, trendPerYear: 1.0, effects: [shift(2026, 6, 1, 0.6)], k: 3, lead: 28, cost: 55.0, pack: 6, coverWeeks: 7 },
  { sku: 'PH-111', name: 'Zinc + vitamin C effervescent', category: 'Supplements', base: 3, trendPerYear: 1.0, effects: [W(2.0)], k: 3, lead: 21, cost: 19.0, pack: 12, coverWeeks: 3 },
  { sku: 'PH-112', name: 'Melatonin gummies', category: 'Supplements', base: 1.8, trendPerYear: 1.0, effects: [], k: 3, lead: 21, cost: 39.0, pack: 6, coverWeeks: 1.2, launch: dayFromYMD(2025, 12, 1) },
  { sku: 'PC-201', name: 'Sunscreen SPF50 body 200 ml', category: 'Skin care', base: 3, trendPerYear: 1.06, effects: [H(2.4), W(1.4)], k: 3, lead: 28, cost: 48.0, pack: 6, coverWeeks: 3 },
  { sku: 'PC-202', name: 'Moisturiser 400 ml', category: 'Skin care', base: 4, trendPerYear: 1.0, effects: [W(1.8)], k: 4, lead: 21, cost: 26.0, pack: 6, coverWeeks: 4 },
  { sku: 'PC-203', name: 'Lip balm', category: 'Skin care', base: 5, trendPerYear: 1.0, effects: [W(1.9)], k: 3, lead: 21, cost: 8.0, pack: 24, coverWeeks: 18 },
  { sku: 'PC-204', name: 'Face wash 150 ml', category: 'Skin care', base: 4.5, trendPerYear: 1.0, effects: [shift(2025, 11, 3, 1.45)], k: 4, lead: 21, cost: 22.0, pack: 12, coverWeeks: 1.4 },
  { sku: 'PC-205', name: 'Vitamin C serum 30 ml', category: 'Skin care', base: 1.2, trendPerYear: 1.5, effects: [], k: 2, lead: 28, cost: 62.0, pack: 6, coverWeeks: 2 },
  { sku: 'PC-206', name: 'Hand cream 75 ml', category: 'Skin care', base: 2, trendPerYear: 1.0, effects: [W(2.0)], k: 3, lead: 21, cost: 15.0, pack: 12, coverWeeks: 5, promoPerWeek: 0.1, promoMult: 3 },
  { sku: 'PC-207', name: 'After-sun gel', category: 'Skin care', base: 0.25, trendPerYear: 1.0, effects: [S(4)], k: 1.5, lead: 28, cost: 24.0, pack: 6, coverWeeks: 8 },
  { sku: 'HY-301', name: 'Shampoo 400 ml', category: 'Hygiene', base: 8, trendPerYear: 1.0, effects: [S(0.85)], k: 6, lead: 14, cost: 17.0, pack: 12, coverWeeks: 2.5, promoPerWeek: 0.15, promoMult: 2.5 },
  { sku: 'HY-302', name: 'Conditioner 400 ml', category: 'Hygiene', base: 4, trendPerYear: 0.96, effects: [S(0.85)], k: 4, lead: 14, cost: 17.0, pack: 12, coverWeeks: 3, promoPerWeek: 0.15, promoMult: 2.5 },
  { sku: 'HY-303', name: 'Deodorant spray', category: 'Hygiene', base: 9, trendPerYear: 1.0, effects: [H(1.5)], k: 5, lead: 14, cost: 13.0, pack: 12, coverWeeks: 2.2 },
  { sku: 'HY-304', name: 'Toothbrush soft x 2', category: 'Hygiene', base: 5, trendPerYear: 1.0, effects: [shift(2026, 4, 6, 0.65)], k: 4, lead: 21, cost: 9.5, pack: 12, coverWeeks: 4 },
  { sku: 'HY-305', name: 'Mouthwash 500 ml', category: 'Hygiene', base: 3.5, trendPerYear: 1.0, effects: [R(1.3)], k: 4, lead: 14, cost: 16.0, pack: 6, coverWeeks: 3 },
  { sku: 'HY-306', name: 'Hand sanitiser 500 ml', category: 'Hygiene', base: 4, trendPerYear: 0.75, effects: [W(1.4)], k: 2.5, lead: 14, cost: 11.0, pack: 12, coverWeeks: 14 },
  { sku: 'HY-307', name: 'Cotton buds x 200', category: 'Hygiene', base: 2.5, trendPerYear: 1.0, effects: [], k: 3, lead: 21, cost: 6.0, pack: 24, coverWeeks: 3 },
  { sku: 'HY-308', name: 'Razor cartridges x 4', category: 'Hygiene', base: 2, trendPerYear: 1.0, effects: [{ type: 'eid', mult: 2.5 }], k: 2.5, lead: 21, cost: 42.0, pack: 6, coverWeeks: 2 },
  { sku: 'BB-401', name: 'Baby diapers size 4 x 60', category: 'Baby', base: 6, trendPerYear: 1.03, effects: [], k: 5, lead: 10, cost: 58.0, pack: 3, coverWeeks: 1.0, promoPerWeek: 0.12, promoMult: 2 },
  { sku: 'BB-402', name: 'Baby wipes x 72', category: 'Baby', base: 10, trendPerYear: 1.0, effects: [S(0.8)], k: 6, lead: 10, cost: 9.0, pack: 12, coverWeeks: 2 },
  { sku: 'BB-403', name: 'Infant formula stage 1', category: 'Baby', base: 3, trendPerYear: 1.0, effects: [shift(2025, 9, 1, 1.6)], k: 5, lead: 14, cost: 75.0, pack: 6, coverWeeks: 1.6 },
  { sku: 'BB-404', name: 'Nappy rash cream', category: 'Baby', base: 0.8, trendPerYear: 1.0, effects: [], k: 2, lead: 21, cost: 23.0, pack: 12, coverWeeks: 7 },
  { sku: 'FA-501', name: 'Elastic bandage 7.5 cm', category: 'First aid', base: 0.4, trendPerYear: 1.0, effects: [], k: 1.5, lead: 28, cost: 12.0, pack: 12, coverWeeks: 12 },
  { sku: 'FA-502', name: 'Plasters x 40', category: 'First aid', base: 2, trendPerYear: 1.0, effects: [{ type: 'school', mult: 1.8 }], k: 3, lead: 21, cost: 11.0, pack: 24, coverWeeks: 4 },
  { sku: 'FA-503', name: 'Digital thermometer', category: 'First aid', base: 0.35, trendPerYear: 1.0, effects: [W(2.5)], k: 1.2, lead: 35, cost: 35.0, pack: 6, coverWeeks: 10 },
  { sku: 'FA-504', name: 'Antiseptic liquid 250 ml', category: 'First aid', base: 1.2, trendPerYear: 1.0, effects: [], k: 2, lead: 21, cost: 14.0, pack: 12, coverWeeks: 5 },
  { sku: 'FA-505', name: 'Blood pressure monitor', category: 'Devices', base: 0.12, trendPerYear: 1.0, effects: [{ type: 'year_end', mult: 2 }], k: 1, lead: 42, cost: 140.0, pack: 1, coverWeeks: 20, extraStock: 2 },
  { sku: 'FA-506', name: 'Face masks x 50', category: 'First aid', base: 6, trendPerYear: 0.6, effects: [W(1.8)], k: 1.5, lead: 21, cost: 15.0, pack: 20, coverWeeks: 25, discontinue: dayFromYMD(2026, 9, 14), extraStock: 60 },
  { sku: 'NW-601', name: 'Electrolyte drink powder', category: 'Supplements', base: 3, trendPerYear: 1.0, effects: [H(1.6)], k: 3, lead: 14, cost: 27.0, pack: 12, coverWeeks: 1.3, launch: dayFromYMD(2026, 3, 2) },
  { sku: 'NW-602', name: 'Collagen powder 300 g', category: 'Supplements', base: 1.5, trendPerYear: 1.0, effects: [], k: 2, lead: 28, cost: 85.0, pack: 6, coverWeeks: 5, launch: dayFromYMD(2025, 10, 6) },
  { sku: 'NW-603', name: 'Blue-light glasses', category: 'Devices', base: 0.3, trendPerYear: 1.0, effects: [], k: 1, lead: 35, cost: 49.0, pack: 6, coverWeeks: 15, launch: dayFromYMD(2025, 6, 2) },
];

const { text, daily } = salesCSV(PRODUCTS, START, END, SEED);
writeFileSync(new URL('../data/holdout_sales.csv', import.meta.url), text);
writeFileSync(new URL('../data/holdout_products.csv', import.meta.url), productsCSV(PRODUCTS, daily, END));
console.log(`holdout_sales.csv: ${text.split('\n').length - 2} rows, ${PRODUCTS.length} products`);
