import { describe, expect, it } from 'vitest';
import { calculateLineItem, round } from './financials';

describe('round (half-up, 2 decimals)', () => {
  it('rounds halfway values up despite float noise', () => {
    expect(round(1.005)).toBe(1.01);
    expect(round(0.345)).toBe(0.35);
    expect(round(-1.005)).toBe(-1.01);
    expect(round(NaN)).toBe(0);
  });
});

describe('calculateLineItem', () => {
  it('adds VAT on top for exclusive pricing', () => {
    const r = calculateLineItem({ price: 100, quantity: 2, taxRate: 15, taxType: 'exclusive' });
    expect(r.taxableAmount).toBe(200);
    expect(r.taxAmount).toBe(30);
    expect(r.total).toBe(230);
  });

  it('extracts VAT from inclusive pricing', () => {
    const r = calculateLineItem({ price: 115, quantity: 1, taxRate: 15, taxType: 'inclusive' });
    expect(r.total).toBe(115);
    expect(r.taxableAmount).toBe(100);
    expect(r.taxAmount).toBe(15);
  });

  it('applies no tax when tax is disabled', () => {
    const r = calculateLineItem({ price: 50, quantity: 3, taxRate: 15, taxType: 'exclusive' }, false);
    expect(r.taxAmount).toBe(0);
    expect(r.total).toBe(150);
  });
});
