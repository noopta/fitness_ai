import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { resolveApiBase, PROD_API_URL } from '@/lib/apiBase';

describe('resolveApiBase', () => {
  it('falls back to production when nothing is set', () => {
    expect(resolveApiBase({})).toBe(PROD_API_URL);
    expect(resolveApiBase({ VITE_API_URL: '  ' })).toBe(PROD_API_URL);
  });
  it('uses VITE_API_URL, without a trailing slash', () => {
    expect(resolveApiBase({ VITE_API_URL: 'https://api.airthreads.ai/dev/api/' })).toBe('https://api.airthreads.ai/dev/api');
  });
});

describe('environment files', () => {
  const read = (f: string) => readFileSync(join(__dirname, '../../..', f), 'utf8');
  it('dev builds talk to the dev API, production builds to prod', () => {
    expect(read('.env.development')).toMatch(/^VITE_API_URL=https:\/\/api\.airthreads\.ai\/dev\/api$/m);
    expect(read('.env.production')).toMatch(/^VITE_API_URL=https:\/\/api\.airthreads\.ai:4009\/api$/m);
  });
});

describe('no hardcoded API host outside lib/apiBase', () => {
  it('every caller imports API_BASE_URL', () => {
    const root = join(__dirname, '..');
    const offenders: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (f === '__tests__') continue;
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f) && !p.endsWith(join('lib', 'apiBase.ts')) && /api\.airthreads\.ai(:4009)?\/api/.test(readFileSync(p, 'utf8'))) offenders.push(p.slice(root.length + 1));
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
