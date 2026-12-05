import { afterEach, describe, expect, it } from 'vitest';
import { getTrustedOrigins } from '../server/config';

const ORIGINAL_APP_ORIGIN = process.env.APP_ORIGIN;

afterEach(() => {
  if (ORIGINAL_APP_ORIGIN === undefined) {
    delete process.env.APP_ORIGIN;
  } else {
    process.env.APP_ORIGIN = ORIGINAL_APP_ORIGIN;
  }
});

describe('getTrustedOrigins', () => {
  it('rejects a wildcard origin', () => {
    process.env.APP_ORIGIN = '*';
    expect(() => getTrustedOrigins(5000)).toThrow(/wildcard/i);
  });

  it('rejects non-HTTP(S) protocols', () => {
    process.env.APP_ORIGIN = 'ftp://careeros.example.com';
    expect(() => getTrustedOrigins(5000)).toThrow(/protocol/i);
  });

  it('parses comma-separated origins into normalized origins', () => {
    process.env.APP_ORIGIN =
      'https://careeros.example.com/app, https://www.careeros.example.com, https://careeros.example.com';
    const origins = getTrustedOrigins(5000);
    expect([...origins]).toEqual([
      'https://careeros.example.com',
      'https://www.careeros.example.com',
    ]);
  });

  it('falls back to local development origins outside production', () => {
    if (process.env.NODE_ENV === 'production') return;
    delete process.env.APP_ORIGIN;
    const origins = getTrustedOrigins(4321);
    expect(origins.has('http://localhost:5173')).toBe(true);
    expect(origins.has('http://127.0.0.1:5173')).toBe(true);
    expect(origins.has('http://localhost:4321')).toBe(true);
    expect(origins.has('http://127.0.0.1:4321')).toBe(true);
  });
});
