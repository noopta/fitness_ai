// The backend's generative UI core is a verbatim copy of the shared package's
// (the backend build compiles src/ only). If one side is edited without the
// other, the server validates surfaces differently from how clients render them.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MARKER = '// GENUI_CORE_START';
const read = (rel: string) => { const t = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'); return t.slice(t.indexOf(MARKER)); };

describe('generative UI core contract', () => {
  it('is identical in the backend and the shared package', () => {
    const backend = read('../agent/genui/core.ts');
    expect(backend.length).toBeGreaterThan(5000);
    expect(backend).toBe(read('../../../packages/agent-ui-core/src/genui.ts'));
  });
});
