import { describe, expect, it } from 'vitest';
import { proxyRuleFor } from '../src/proxy';

describe('proxy allowlist', () => {
  it('allows listed https hosts', () => {
    expect(proxyRuleFor(new URL('https://api.weather.gov/alerts/active'))).toBeDefined();
  });
  it('rejects unlisted hosts', () => {
    expect(proxyRuleFor(new URL('https://example.com/'))).toBeUndefined();
  });
  it('rejects plain http even for listed hosts', () => {
    expect(proxyRuleFor(new URL('http://api.weather.gov/alerts'))).toBeUndefined();
  });
  it('sends a User-Agent to NWS', () => {
    const rule = proxyRuleFor(new URL('https://api.weather.gov/points/35,-97'));
    expect(rule?.headers?.({})['User-Agent']).toMatch(/^Stormchaser\//);
  });
});
