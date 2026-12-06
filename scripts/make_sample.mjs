// Generates the sample / development dataset: a fictional neighbourhood
// grocery store in Dubai with 30 products and almost three years of daily sales
// (1 Jan 2024 - 29 Nov 2026). Used for the live demo and for developing the
// forecasting rules. All data is synthetic.
//
//   node scripts/make_sample.mjs   ->  data/sample_sales.csv, data/sample_products.csv

import { writeFileSync, mkdirSync } from 'node:fs';
import { dayFromYMD } from '../src/dates.js';
import { salesCSV, productsCSV } from './synth.mjs';

const START = dayFromYMD(2024, 1, 1);
const END = dayFromYMD(2026, 11, 29);
const SEED = 20240101;

const R = (mult) => ({ type: 'ramadan', mult });
const E = (mult) => ({ type: 'eid', mult });
const S = (mult) => ({ type: 'summer', mult });

// base = average units per day; k = noise (lower = noisier); coverWeeks = stock on hand in weeks of sales
export const PRODUCTS = [
  { sku: 'GR-1001', name: 'Basmati rice 5 kg', category: 'Staples', base: 9, trendPerYear: 1.04, effects: [R(1.35), E(1.2), S(0.8)], k: 20, lead: 14, cost: 38.5, pack: 4, coverWeeks: 3.2 },
  { sku: 'GR-1002', name: 'Sunflower oil 1.8 L', category: 'Staples', base: 7, trendPerYear: 1.0, effects: [R(1.25), S(0.8)], k: 15, lead: 14, cost: 14.25, pack: 6, coverWeeks: 1.1 },
  { sku: 'GR-1003', name: 'White sugar 2 kg', category: 'Staples', base: 6, trendPerYear: 0.97, effects: [R(1.4), E(1.3), S(0.85)], k: 15, lead: 10, cost: 8.75, pack: 10, coverWeeks: 2.5 },
  { sku: 'GR-1004', name: 'Plain flour 2 kg', category: 'Staples', base: 4, trendPerYear: 1.0, effects: [R(1.5), E(1.2), S(0.8)], k: 10, lead: 10, cost: 6.5, pack: 10, coverWeeks: 3 },
  { sku: 'GR-1005', name: 'Red lentils 1 kg', category: 'Staples', base: 3, trendPerYear: 1.06, effects: [R(1.3), S(0.85)], k: 8, lead: 21, cost: 7.25, pack: 12, coverWeeks: 22 },
  { sku: 'DA-2001', name: 'Fresh milk 2 L', category: 'Dairy', base: 40, trendPerYear: 1.03, effects: [S(0.78)], k: 40, lead: 3, cost: 9.5, pack: 6, coverWeeks: 0.4 },
  { sku: 'DA-2002', name: 'Laban 1 L', category: 'Dairy', base: 22, trendPerYear: 1.0, effects: [R(1.6), S(0.8)], k: 25, lead: 3, cost: 4.25, pack: 12, coverWeeks: 0.2 },
  { sku: 'DA-2003', name: 'Greek yoghurt 500 g', category: 'Dairy', base: 8, trendPerYear: 1.18, effects: [S(0.85)], k: 12, lead: 5, cost: 7.0, pack: 6, coverWeeks: 0.9 },
  { sku: 'DA-2004', name: 'Oat milk 1 L', category: 'Dairy', base: 2.5, trendPerYear: 1.55, effects: [S(0.85)], k: 6, lead: 14, cost: 11.5, pack: 6, coverWeeks: 2.6 },
  { sku: 'DA-2005', name: 'Processed cheese slices', category: 'Dairy', base: 6, trendPerYear: 0.92, effects: [S(0.85)], k: 10, lead: 7, cost: 8.25, pack: 12, coverWeeks: 6 },
  { sku: 'BV-3001', name: 'Water 1.5 L x 6', category: 'Beverages', base: 25, trendPerYear: 1.02, effects: [{ type: 'hot', mult: 1.45 }, S(0.85)], k: 25, lead: 5, cost: 6.0, pack: 4, coverWeeks: 1.6 },
  { sku: 'BV-3002', name: 'Fruit cordial 710 ml', category: 'Beverages', base: 1.5, trendPerYear: 1.0, effects: [R(7), { type: 'pre_eid', mult: 1.3 }], k: 6, lead: 21, cost: 9.0, pack: 12, coverWeeks: 5 },
  { sku: 'BV-3003', name: 'Orange juice 1 L', category: 'Beverages', base: 9, trendPerYear: 1.0, effects: [R(1.7), S(0.8)], k: 12, lead: 4, cost: 7.5, pack: 6, coverWeeks: 1.2, promoPerWeek: 0.08 },
  { sku: 'BV-3004', name: 'Cola 330 ml x 6', category: 'Beverages', base: 10, trendPerYear: 0.95, effects: [{ type: 'hot', mult: 1.25 }, S(0.85)], k: 10, lead: 7, cost: 10.5, pack: 4, coverWeeks: 2.4, promoPerWeek: 0.12, promoMult: 2.2 },
  { sku: 'BV-3005', name: 'Energy drink 250 ml', category: 'Beverages', base: 5, trendPerYear: 1.22, effects: [S(0.8)], k: 6, lead: 7, cost: 4.75, pack: 24, coverWeeks: 3 },
  { sku: 'BV-3006', name: 'Arabic coffee 250 g', category: 'Beverages', base: 1.2, trendPerYear: 1.0, effects: [R(1.8), E(2.5)], k: 5, lead: 21, cost: 18.0, pack: 12, coverWeeks: 7 },
  { sku: 'SN-4001', name: 'Medjool dates 1 kg', category: 'Snacks', base: 1.2, trendPerYear: 1.03, effects: [R(6), E(2)], k: 4, lead: 28, cost: 32.0, pack: 6, coverWeeks: 30 },
  { sku: 'SN-4002', name: 'Potato crisps family pack', category: 'Snacks', base: 11, trendPerYear: 1.0, effects: [S(0.8)], k: 8, lead: 7, cost: 5.5, pack: 12, coverWeeks: 2, promoPerWeek: 0.1, promoMult: 2 },
  { sku: 'SN-4003', name: 'Chocolate bar 4-pack', category: 'Snacks', base: 6, trendPerYear: 1.02, effects: [E(1.8), { type: 'hot', mult: 0.8 }, { type: 'year_end', mult: 1.4 }], k: 8, lead: 14, cost: 7.0, pack: 24, coverWeeks: 2.8 },
  { sku: 'SN-4004', name: 'Mixed nuts 500 g', category: 'Snacks', base: 1.5, trendPerYear: 1.0, effects: [R(1.6), E(2.2), { type: 'year_end', mult: 1.5 }], k: 4, lead: 21, cost: 24.0, pack: 6, coverWeeks: 5 },
  { sku: 'SN-4005', name: 'Ice cream tub 1 L', category: 'Frozen', base: 4, trendPerYear: 1.05, effects: [{ type: 'hot', mult: 2.2 }, S(0.8)], k: 6, lead: 7, cost: 12.0, pack: 6, coverWeeks: 2.5 },
  { sku: 'HH-5001', name: 'Dishwashing liquid 1 L', category: 'Household', base: 4, trendPerYear: 1.0, effects: [S(0.85)], k: 8, lead: 14, cost: 6.25, pack: 12, coverWeeks: 3.5 },
  { sku: 'HH-5002', name: 'Laundry detergent 3 kg', category: 'Household', base: 2, trendPerYear: 0.98, effects: [S(0.85)], k: 5, lead: 21, cost: 29.0, pack: 4, coverWeeks: 3, promoPerWeek: 0.06, promoMult: 2.5 },
  { sku: 'HH-5003', name: 'Tissue box 5-pack', category: 'Household', base: 3, trendPerYear: 1.0, effects: [S(0.85)], k: 6, lead: 14, cost: 11.0, pack: 8, coverWeeks: 19 },
  { sku: 'HH-5004', name: 'Aluminium foil roll', category: 'Household', base: 0.6, trendPerYear: 1.0, effects: [R(1.6), E(2)], k: 3, lead: 21, cost: 8.5, pack: 12, coverWeeks: 6 },
  { sku: 'HH-5005', name: 'Bug spray 400 ml', category: 'Household', base: 0.5, trendPerYear: 1.0, effects: [{ type: 'hot', mult: 2.5 }], k: 2, lead: 21, cost: 13.5, pack: 12, coverWeeks: 4 },
  { sku: 'PC-6001', name: 'Sunscreen SPF50', category: 'Personal care', base: 0.4, trendPerYear: 1.1, effects: [{ type: 'hot', mult: 2.5 }, { type: 'winter', mult: 1.3 }], k: 2, lead: 28, cost: 34.0, pack: 6, coverWeeks: 9 },
  { sku: 'PC-6002', name: 'Toothpaste 100 ml', category: 'Personal care', base: 3, trendPerYear: 1.0, effects: [S(0.85)], k: 8, lead: 14, cost: 6.0, pack: 12, coverWeeks: 4 },
  { sku: 'ST-7001', name: 'A4 notebook 5-pack', category: 'Stationery', base: 0.3, trendPerYear: 1.0, effects: [{ type: 'school', mult: 14 }], k: 2, lead: 35, cost: 15.0, pack: 10, coverWeeks: 2, extraStock: 30 },
  { sku: 'NP-8001', name: 'Protein snack bar', category: 'Snacks', base: 5, trendPerYear: 1.1, effects: [S(0.85)], k: 6, lead: 14, cost: 6.75, pack: 12, coverWeeks: 1.3, launch: dayFromYMD(2025, 9, 1) },
];

mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
const { text, daily } = salesCSV(PRODUCTS, START, END, SEED);
writeFileSync(new URL('../data/sample_sales.csv', import.meta.url), text);
writeFileSync(new URL('../data/sample_products.csv', import.meta.url), productsCSV(PRODUCTS, daily, END));
console.log(`sample_sales.csv: ${text.split('\n').length - 2} rows, ${PRODUCTS.length} products`);
