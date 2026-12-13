import { describe, expect, it } from 'vitest';
import { freeArea } from './visibleArea';

const view = { left: 0, top: 0, right: 1366, bottom: 768 };

describe('freeArea', () => {
  it('trims the desktop rails, top bar and time bar', () => {
    const a = freeArea(view, [
      { left: 12, top: 38, right: 1354, bottom: 82 }, // top bar
      { left: 12, top: 94, right: 280, bottom: 678 }, // left rail
      { left: 1034, top: 94, right: 1354, bottom: 678 }, // drawer
      { left: 12, top: 688, right: 1354, bottom: 744 }, // time bar
    ]);
    expect(a).toEqual({ left: 280, top: 82, right: 1034, bottom: 688 });
  });
  it('trims a phone bottom sheet', () => {
    const phone = { left: 0, top: 0, right: 375, bottom: 812 };
    const a = freeArea(phone, [{ left: 0, top: 420, right: 375, bottom: 812 }]);
    expect(a.bottom).toBe(420);
    expect(a.left).toBe(0);
  });
  it('handles a sheet running off screen with the time bar stacked on it', () => {
    const phone = { left: 0, top: 0, right: 375, bottom: 812 };
    const a = freeArea(phone, [
      { left: 12, top: 12, right: 363, bottom: 56 }, // top bar
      { left: 8, top: -594, right: 367, bottom: -16 }, // closed layers menu, off screen
      { left: 0, top: 401, right: 375, bottom: 1149 }, // sheet
      { left: 8, top: 341, right: 367, bottom: 393 }, // time bar
    ]);
    expect(a).toEqual({ left: 0, top: 56, right: 375, bottom: 341 });
  });
  it('ignores a panel covering almost everything', () => {
    expect(freeArea(view, [{ left: 0, top: 0, right: 1366, bottom: 760 }])).toEqual(view);
  });
});
