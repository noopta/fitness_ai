/** The web exercise window: the 3D demo when there is one, the video when there isn't or it can't load. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DemoCommand, DemoEvent } from '@axiom/exercise-demo';

const h = vi.hoisted(() => ({ emit: null as any, run: null as any, show: null as any, throws: false }));
vi.mock('@/exercise-demo/stage', () => ({
  openStage: (_c: unknown, emit: (e: DemoEvent) => void) => {
    if (h.throws) throw new Error('no WebGL');
    h.emit = emit;
    return { show: h.show, run: h.run, dispose: () => {} };
  },
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { coachProfile: '{"gender":"female"}' } }) }));
vi.mock('@/lib/api', () => ({ authFetch: async () => ({ ok: true, json: async () => ({ videoId: 'abc', title: 'How to', thumbnail: 't.jpg' }) }) }));

import { ExerciseDetailModal } from '@/components/coach/ExerciseDetailModal';

const open = (exercise: string) => render(<ExerciseDetailModal exercise={{ exercise, sets: 3, reps: '5', intensity: 'RPE 8' }} onClose={() => {}} />);
const ready: DemoEvent = { type: 'ready', muscles: [{ name: 'Quads', share: 1 }], mistakes: [{ id: 'knees', region: 'knees', label: 'Knees cave in' }] };
const sent = () => h.run.mock.calls.map((c: [DemoCommand]) => c[0]);

describe('ExerciseDetailModal', () => {
  beforeEach(() => { h.throws = false; h.run = vi.fn(); h.show = vi.fn(async () => {}); });

  it('shows the 3D demo on the profile’s body and names the version shown', async () => {
    open('Back Squat');
    await screen.findByRole('img', { name: /3D demonstration of Barbell Squat/i });
    expect(h.show).toHaveBeenCalledWith({ id: 'barbell-squat', sex: 'female' });
    expect(screen.getByText('Shown: Barbell Squat')).toBeInTheDocument();
  });

  it('drives the player from the controls and from a tap on the body', async () => {
    open('Back Squat');
    await screen.findByRole('img', { name: /3D/ });
    act(() => h.emit(ready));
    await userEvent.click(screen.getByRole('button', { name: 'Knees cave in' }));
    await userEvent.click(screen.getByRole('button', { name: 'Done right' }));
    expect(sent()).toEqual([{ type: 'select', index: 0 }, { type: 'compare', id: 'knees', wrong: true }, { type: 'compare', id: 'knees', wrong: false }]);
    act(() => h.emit({ type: 'muscle', index: 1 }));
    expect(screen.getByRole('button', { name: 'Quads' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Done right' })).toBeNull();
  });

  it('can switch to the video and back', async () => {
    open('Back Squat');
    await userEvent.click(await screen.findByRole('button', { name: 'Watch a video' }));
    expect(screen.getByRole('button', { name: /watch back squat tutorial/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'See it in 3D' }));
    expect(await screen.findByRole('img', { name: /3D/ })).toBeInTheDocument();
  });

  it.each([['the data cannot load', false], ['there is no WebGL', true]])('goes back to the video when %s', async (_why, throws) => {
    h.throws = throws;
    open('Back Squat');
    if (!throws) { await screen.findByRole('img', { name: /3D/ }); act(() => h.emit({ type: 'error' })); }
    expect(await screen.findByRole('button', { name: /watch back squat tutorial/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'See it in 3D' })).toBeNull();
  });

  it('shows only the video for a lift without a demo', async () => {
    open('Pin Press');
    expect(await screen.findByRole('button', { name: /watch pin press tutorial/i })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /3D/ })).toBeNull();
  });
});
