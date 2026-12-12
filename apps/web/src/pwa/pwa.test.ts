import { describe, expect, it } from 'vitest';
import { isIosSafari } from './pwaStore';

describe('pwa', () => {
  it('detects iOS Safari (the only browser that needs the Home Screen hint)', () => {
    const safari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const chromeIos = safari.replace('Version/18.0', 'CriOS/131.0');
    expect(isIosSafari(safari)).toBe(true);
    expect(isIosSafari(chromeIos)).toBe(false);
    expect(isIosSafari('Mozilla/5.0 (Windows NT 10.0) Chrome/131 Safari/537.36')).toBe(false);
  });
});
