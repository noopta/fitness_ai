// The form-video bucket: an empty setting means storage off, never a derived
// (prod) name; the dev env blanks it (review of trail #2).
import { describe, it, expect, vi } from 'vitest';
vi.hoisted(() => { process.env.OPENAI_API_KEY ||= 'test-not-used'; });
import { formVideoBucket } from '../services/geminiService.js';
// @ts-expect-error — plain .mjs build script, no type declarations
import { devOverrides } from '../../scripts/env/policy.mjs';

describe('formVideoBucket', () => {
  it('unset: the project default name', () => {
    expect(formVideoBucket({} as NodeJS.ProcessEnv, 'proj-1')).toBe('axiom-form-videos-proj-1');
  });
  it('set: that bucket', () => {
    expect(formVideoBucket({ GCP_FORM_VIDEO_BUCKET: 'my-bucket' } as NodeJS.ProcessEnv, 'proj-1')).toBe('my-bucket');
  });
  it('set but empty: storage off, never the derived prod name', () => {
    expect(formVideoBucket({ GCP_FORM_VIDEO_BUCKET: '' } as NodeJS.ProcessEnv, 'proj-1')).toBeNull();
    expect(formVideoBucket({ GCP_FORM_VIDEO_BUCKET: '  ' } as NodeJS.ProcessEnv, 'proj-1')).toBeNull();
  });
  it('the dev env blanks both buckets', () => {
    const d = devOverrides();
    expect(d.GCP_FORM_VIDEO_BUCKET).toBe('');
    expect(d.GCP_MEDIA_BUCKET).toBe('');
    expect(formVideoBucket(d as NodeJS.ProcessEnv, 'prod-project')).toBeNull();
  });
});
