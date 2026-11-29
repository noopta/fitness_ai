// The web's declarative card view (AxiomCardView) shows what mobile shows
// before a user acts: program-change diffs, questions with their answers, and
// the client actions the web can run (re-review of trail #4).
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AxiomCardView, GenUICardContext, webClientAction, WEB_PAGES, type GenUICardActions } from '@/features/genui/catalog';

const show = (card: any, ctx: Partial<GenUICardActions> = {}) => {
  const value: GenUICardActions = { act: vi.fn(async () => {}), undo: vi.fn(async () => {}), ...ctx };
  render(<GenUICardContext.Provider value={value}><AxiomCardView card={card} /></GenUICardContext.Provider>);
  return value;
};

describe('AxiomCardView before Apply', () => {
  it('renders a program-edit diff (before → after, removed) above the Apply button', () => {
    const card = { id: 'p1', fn: 'PRG-02', pattern: 'proposal', meta: { label: 'Swap squats' }, state: { status: 'live' },
      diff: [{ key: 'Thursday · Back squat', from: '4×5 @ 120 kg', to: 'Leg press 4×10' }, { key: 'Friday · Lunges', to: '3×12', removed: true }],
      actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }, { id: 'keep', label: 'Keep mine', kind: 'secondary' }] };
    const { act } = show(card);
    const diff = document.querySelector('[data-card-diff]')!;
    expect(diff.textContent).toContain('Thursday · Back squat');
    expect(diff.textContent).toContain('4×5 @ 120 kg');
    expect(diff.textContent).toContain('Leg press 4×10');
    expect(diff.textContent).toMatch(/3×12.*removed/);
    const apply = screen.getByRole('button', { name: 'Apply' });
    expect(diff.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(apply);
    expect(act).toHaveBeenCalledWith('p1', 'apply');
  });
});

describe('question cards (ask / options)', () => {
  const card = { id: 'q1', fn: 'NUT-20', pattern: 'ask', state: { status: 'live' }, ask: { q: 'How many meals a day?', options: ['2', '3', '4+'] }, actions: [{ id: 'pause', label: 'Pause', kind: 'secondary' }] };
  it('shows the question and answers it through the answer endpoint', async () => {
    const answer = vi.fn(async () => {});
    show(card, { answer });
    expect(screen.getByText('How many meals a day?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '3' }));
    await waitFor(() => expect(answer).toHaveBeenCalledWith('q1', { option: 1 }));
    expect(screen.getByRole('button', { name: '3' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '4+' })).toBeDisabled();
  });
  it('lets the user pick again if the answer fails', async () => {
    const answer = vi.fn(async () => { throw new Error('nope'); });
    show(card, { answer });
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '2' })).not.toBeDisabled());
  });
  it('a bare options list (no ask) is answerable too', async () => {
    const answer = vi.fn(async () => {});
    show({ id: 'q2', fn: 'PRO-01', pattern: 'ask', state: { status: 'live' }, options: ['Yes', 'Not now'] }, { answer });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(answer).toHaveBeenCalledWith('q2', { option: 1 }));
  });
});

describe('client actions', () => {
  const build = { id: 'b1', fn: 'PRG-04', pattern: 'glance', state: { status: 'live' }, meta: { label: 'Build your program' },
    actions: [
      { id: 'chat', label: 'Answer here, one at a time', kind: 'primary', client: { action: 'send_message', args: { text: 'Let’s build it here, one question at a time.' } } },
      { id: 'interview', label: 'Open the intake interview', kind: 'secondary', client: { action: 'open_page', args: { page: 'intake' } } },
      { id: 'hist', label: 'See history', kind: 'secondary', client: { action: 'open_page', args: { page: 'history' } } },
    ] };
  it('send_message posts the text as the user; open_page navigates to a web route; pages the web lacks are not offered', () => {
    const send = vi.fn(); const navigate = vi.fn();
    const { act } = show(build, { send, navigate });
    fireEvent.click(screen.getByRole('button', { name: 'Answer here, one at a time' }));
    expect(send).toHaveBeenCalledWith('Let’s build it here, one question at a time.');
    fireEvent.click(screen.getByRole('button', { name: 'See history' }));
    expect(navigate).toHaveBeenCalledWith('/history');
    expect(screen.queryByRole('button', { name: 'Open the intake interview' })).toBeNull();
    expect(act).not.toHaveBeenCalled();
  });
  it('without a chat to send into, client actions are hidden rather than dead', () => {
    show(build);
    expect(screen.queryByRole('button', { name: 'Answer here, one at a time' })).toBeNull();
  });
  it('webClientAction maps only known pages and non-empty messages', () => {
    expect(webClientAction({ client: { action: 'open_page', args: { page: 'history' } } })).toEqual({ kind: 'open', path: WEB_PAGES.history });
    expect(webClientAction({ client: { action: 'open_page', args: { page: 'foodsearch' } } })).toBeNull();
    expect(webClientAction({ client: { action: 'send_message', args: { text: '  ' } } })).toBeNull();
    expect(webClientAction({ client: { action: 'reset_password' } })).toBeNull();
  });
});

describe('choices vs answers (re-review of trail #4)', () => {
  const report = { id: 'r1', fn: 'SOC-05', pattern: 'confirm', state: { status: 'live' }, meta: { label: 'Report post' },
    options: ['Harassment', 'Spam', 'Something else'], choice: { options: ['Harassment', 'Spam', 'Something else'], value: -1, field: 'reason' },
    actions: [{ id: 'report', label: 'Report', kind: 'destructive' }, { id: 'cancel', label: 'Cancel', kind: 'cancel' }] };
  it('a reason is a selection sent with Report, never an answer', async () => {
    const answer = vi.fn(async () => {});
    const { act } = show(report, { answer });
    const reportBtn = screen.getByRole('button', { name: 'Report' });
    expect(reportBtn).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Spam' }));
    expect(answer).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'Spam' })).toHaveAttribute('aria-checked', 'true');
    expect(reportBtn).not.toBeDisabled();
    fireEvent.click(reportBtn);
    expect(act).toHaveBeenCalledWith('r1', 'report', { choice: 1 });
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toBeDisabled();
  });
});

describe('the next card an answer returns', () => {
  it('renders under the answered card (assessment questions come back without a new turn)', () => {
    const q1 = { id: 'a1', fn: 'NUT-20', pattern: 'ask', state: { status: 'answered', line: '3' }, ask: { q: 'Meals a day?', options: ['2', '3'] } };
    const q2 = { id: 'a2', fn: 'NUT-20', pattern: 'ask', state: { status: 'live' }, ask: { q: 'Any foods you avoid?', options: ['None', 'Dairy'] } };
    show(q1, { answer: vi.fn(async () => {}), followUpOf: (id: string) => (id === 'a1' ? q2 : undefined) });
    expect(screen.getByText('Any foods you avoid?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dairy' })).toBeInTheDocument();
  });
});

describe('typed confirmation, drafts, and parts the web cannot show (trail #4 round 4)', () => {
  const del = { id: 'd1', fn: 'ACC-03', pattern: 'confirm', state: { status: 'live' }, meta: { label: 'Delete account' },
    lose: { items: ['8 months of data'], keep: 'Payment records are kept for 7 years.', typed: 'DELETE' },
    options: ['Too expensive', 'Other'], choice: { options: ['Too expensive', 'Other'], value: -1, field: 'reason' },
    actions: [{ id: 'delete', label: 'Delete account', kind: 'destructive', requiresTyped: 'DELETE' }, { id: 'keep', label: 'Keep my account', kind: 'cancel' }] };
  it('account deletion needs the typed word, and sends it (with the reason) with the action', () => {
    const { act } = show(del);
    const btn = screen.getByRole('button', { name: 'Delete account' });
    fireEvent.click(screen.getByRole('radio', { name: 'Other' }));
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), { target: { value: 'delet' } });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), { target: { value: 'DELETE' } });
    expect(btn).not.toBeDisabled();
    fireEvent.click(btn);
    expect(act).toHaveBeenCalledWith('d1', 'delete', { choice: 1, typed: 'DELETE' });
    expect(screen.getByRole('button', { name: 'Keep my account' })).not.toBeDisabled();
  });
  it('a draft shows recipient, audience and message before Send', () => {
    show({ id: 'm1', fn: 'SOC-12', pattern: 'draft', state: { status: 'live' }, meta: { label: 'Draft · message' },
      draft: { to: 'Sam', audience: 'Only Sam sees this', body: 'Leg day at 6?' },
      actions: [{ id: 'send', label: 'Send', kind: 'primary' }, { id: 'cancel', label: 'Cancel', kind: 'cancel' }] });
    const d = document.querySelector('[data-card-draft]')!;
    expect(d.textContent).toContain('Sam');
    expect(d.textContent).toContain('Only Sam sees this');
    expect(d.textContent).toContain('Leg day at 6?');
    const send = screen.getByRole('button', { name: 'Send' });
    expect(d.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('a card with a part the web cannot show offers no actions, and points to the app', () => {
    const { act } = show({ id: 's1', fn: 'SCH-01', pattern: 'proposal', state: { status: 'live' }, meta: { label: 'This week' },
      tiles: [{ d: 'Mon', s: 'planned' }], actions: [{ id: 'apply', label: 'Apply', kind: 'primary' }] });
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    expect(screen.getByText('Finish this in the Axiom app.')).toBeInTheDocument();
    expect(act).not.toHaveBeenCalled();
  });
  it('unsupportedParts is safe by default: an unknown part counts as unsupported', async () => {
    const { unsupportedParts } = await import('@/features/genui/catalog');
    expect(unsupportedParts({ id: 'x', fn: 'X', rows: [], actions: [] })).toEqual([]);
    expect(unsupportedParts({ id: 'x', batch: {}, futurePart: 1 })).toEqual(['batch', 'futurePart']);
    expect(unsupportedParts({ id: 'x', tiles: null, review: false })).toEqual([]);
  });
});
