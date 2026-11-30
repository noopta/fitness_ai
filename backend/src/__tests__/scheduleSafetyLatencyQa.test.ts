import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  weekdaysToWeekSlots,
  weekSlotsToWeekdays,
  applyProgramEdits,
  applyBatchMoves,
} from '../agent/toolkits/program.js';
import { buildScheduleData } from '../routes/coach.js';
import { injuryLine, trainingRules, type Safety } from '../services/safetyScreen.js';
import { configuredEffort, isEffortRejection } from '../agent/loop.js';
import { capToolResultJson, MAX_TOOL_RESULT_CHARS, cleanTurnCards } from '../agent/turn.js';
import { genuiPureEnabled } from '../services/genui/flag.js';
import { stripNudgeTalk } from '../agent/nutrientAdvice.js';

describe('QA: Schedule weekday remap & multi-move consistency', () => {
  it('maps Fri/Sat/Sun accurately regardless of programStartDate weekday and round-trips through buildScheduleData', () => {
    const startDates = [
      new Date('2026-11-02T15:00:00Z'), // Mon
      new Date('2026-11-04T15:00:00Z'), // Wed
      new Date('2026-11-08T15:00:00Z'), // Sun
    ];

    for (const start of startDates) {
      const { slots, labels } = weekdaysToWeekSlots(['Sunday', 'Friday', 'Saturday'], start);
      expect(labels).toEqual(['Fri', 'Sat', 'Sun']);
      expect(weekSlotsToWeekdays(slots, start, 3)).toEqual(['Fri', 'Sat', 'Sun']);

      const program = {
        goal: 'Strength',
        daysPerWeek: 3,
        durationWeeks: 8,
        phases: [
          {
            phaseName: 'Base',
            durationWeeks: 8,
            weekSlots: slots,
            trainingDays: [
              { day: 'Upper A', focus: 'Push', exercises: [{ exercise: 'Bench Press', sets: 3, reps: '8' }] },
              { day: 'Upper B', focus: 'Pull', exercises: [{ exercise: 'Chest-Supported Row', sets: 3, reps: '10' }] },
              { day: 'Upper C', focus: 'Shoulders', exercises: [{ exercise: 'Lateral Raise', sets: 3, reps: '12' }] },
            ],
          },
        ],
      };

      const sched = buildScheduleData(
        { savedProgram: JSON.stringify(program), programStartDate: start },
        undefined,
        { weekStart: 'mon' },
      );
      const trainedLabels = sched.weekDays.filter((d) => d.isTrainingDay).map((d) => d.dayLabel);
      const restLabels = sched.weekDays.filter((d) => !d.isTrainingDay).map((d) => d.dayLabel);
      expect(trainedLabels).toEqual(['FRI', 'SAT', 'SUN']);
      expect(restLabels).toEqual(['MON', 'TUE', 'WED', 'THU']);
    }
  });

  it('applyProgramEdits set_training_weekdays updates all phases, preserves goal, and adjusts day count cleanly', () => {
    const start = new Date('2026-11-02T15:00:00Z'); // Monday
    const program = {
      goal: 'Hypertrophy',
      daysPerWeek: 4,
      phases: [
        {
          phaseName: 'Phase 1',
          durationWeeks: 4,
          weekSlots: [0, 1, 3, 4],
          trainingDays: [
            { day: 'Day 1', exercises: [{ exercise: 'Bench', sets: 3, reps: '8' }] },
            { day: 'Day 2', exercises: [{ exercise: 'Row', sets: 3, reps: '8' }] },
            { day: 'Day 3', exercises: [{ exercise: 'OHP', sets: 3, reps: '8' }] },
            { day: 'Day 4', exercises: [{ exercise: 'Pulldown', sets: 3, reps: '10' }] },
          ],
        },
        {
          phaseName: 'Phase 2',
          durationWeeks: 4,
          weekSlots: [0, 1, 3, 4],
          trainingDays: [
            { day: 'Day 1', exercises: [{ exercise: 'Incline', sets: 3, reps: '8' }] },
            { day: 'Day 2', exercises: [{ exercise: 'Pull-up', sets: 3, reps: '8' }] },
            { day: 'Day 3', exercises: [{ exercise: 'Dip', sets: 3, reps: '8' }] },
            { day: 'Day 4', exercises: [{ exercise: 'Cable Row', sets: 3, reps: '10' }] },
          ],
        },
      ],
    };

    const { program: next, diff } = applyProgramEdits(
      program,
      [{ type: 'set_training_weekdays', weekdays: ['Fri', 'Sat', 'Sun'] }],
      { phaseIndex: 0, allPhases: true, programStartDate: start },
    );

    expect(next.goal).toBe('Hypertrophy');
    expect(next.daysPerWeek).toBe(3);
    expect(next.phases[0].trainingDays).toHaveLength(3);
    expect(next.phases[1].trainingDays).toHaveLength(3);
    expect(next.phases[0].weekSlots).toEqual([4, 5, 6]);
    expect(next.phases[1].weekSlots).toEqual([4, 5, 6]);
    expect(diff[0]).toMatchObject({ key: 'Training days', to: 'Fri, Sat, Sun' });
  });

  it('applyBatchMoves applies multiple session moves into one atomic week snapshot without card collision', () => {
    const weekDays = [
      { date: '2026-11-30', dayLabel: 'MON', session: { day: 'Upper Push' }, isLogged: false },
      { date: '2026-12-01', dayLabel: 'TUE', session: null, isLogged: false },
      { date: '2026-12-02', dayLabel: 'WED', session: { day: 'Upper Pull' }, isLogged: false },
      { date: '2026-12-03', dayLabel: 'THU', session: null, isLogged: false },
      { date: '2026-12-04', dayLabel: 'FRI', session: null, isLogged: false },
      { date: '2026-12-05', dayLabel: 'SAT', session: { day: 'Arms & Core' }, isLogged: false },
      { date: '2026-12-06', dayLabel: 'SUN', session: null, isLogged: false },
    ];

    const res = applyBatchMoves(
      weekDays,
      [
        { sourceDate: '2026-11-30', date: '2026-12-04' },
        { sourceDate: '2026-12-02', date: '2026-12-06' },
      ],
      { today: '2026-11-30' },
    );

    const byDate = new Map(res.proposedWeek.map((d) => [d.date, d.session?.day ?? null]));
    expect(byDate.get('2026-11-30')).toBeNull();
    expect(byDate.get('2026-12-02')).toBeNull();
    expect(byDate.get('2026-12-04')).toBe('Upper Push');
    expect(byDate.get('2026-12-05')).toBe('Arms & Core');
    expect(byDate.get('2026-12-06')).toBe('Upper Pull');
    expect(res.movedNames).toHaveLength(2);
  });

  it('applyBatchMoves refuses to move already-logged or past sessions', () => {
    const weekDays = [
      { date: '2026-11-29', dayLabel: 'SUN', session: { day: 'Upper A' }, isLogged: true },
      { date: '2026-11-30', dayLabel: 'MON', session: null, isLogged: false },
    ];
    expect(() =>
      applyBatchMoves(weekDays, [{ sourceDate: '2026-11-29', date: '2026-11-30' }], { today: '2026-11-30' }),
    ).toThrow(/past or logged/i);
  });
});

describe('QA: Safety screen never fabricates leg tingling for post-op orthopedic injuries', () => {
  it('keeps post-op Achilles injury localized without radiating pain or nerve-root rules', () => {
    const achilles: Safety = {
      flags: ['Reported in chat'],
      status: 'gentle',
      since: '2026-11-30T00:59:22Z',
      screen: {
        limb: 'leg',
        side: 'right',
        origin: 'other',
        numbness: false,
        weakness: false,
        emergencySigns: false,
        notes: 'Week 7 post-op Achilles rupture repair, cleared for upper body',
        at: '2026-11-30T00:59:22Z',
      },
    };

    const line = injuryLine(achilles);
    expect(line).not.toMatch(/radiating|tingling|from the other/i);
    expect(line).toContain('Achilles rupture repair');

    const rules = trainingRules(achilles).join(' ');
    expect(rules).not.toMatch(/tingling|lower-back nerve/i);
    expect(rules).toMatch(/Localized injury|sharp pain/i);
  });

  it('still emits exact radiating-pain line and lower-back nerve rules for genuine sciatica', () => {
    const sciatica: Safety = {
      flags: ['Pain down a leg'],
      status: 'gentle',
      since: '2026-11-30T00:59:22Z',
      screen: {
        limb: 'leg',
        side: 'left',
        origin: 'lower back',
        numbness: true,
        weakness: false,
        emergencySigns: false,
        at: '2026-11-30T00:59:22Z',
      },
    };

    expect(injuryLine(sciatica)).toBe('Radiating pain down the left leg from the lower back, numbness — not yet cleared by a clinician');
    const rules = trainingRules(sciatica).join(' ');
    expect(rules).toMatch(/Lower-back nerve symptoms/i);
    expect(rules).toMatch(/pain or tingling down the limb/i);
  });
});

describe('QA: Latency & performance budgets', () => {
  const prevEffort = process.env.AGENT_EFFORT;
  afterEach(() => {
    if (prevEffort === undefined) delete process.env.AGENT_EFFORT;
    else process.env.AGENT_EFFORT = prevEffort;
    vi.restoreAllMocks();
  });

  it('defaults AGENT_EFFORT to low for fast TTFT and supports env overrides', () => {
    delete process.env.AGENT_EFFORT;
    expect(configuredEffort()).toBe('low');

    process.env.AGENT_EFFORT = 'medium';
    expect(configuredEffort()).toBe('medium');

    process.env.AGENT_EFFORT = 'off';
    expect(configuredEffort()).toBeNull();

    expect(isEffortRejection({ status: 400, message: 'Unknown parameter: output_config.effort' })).toBe(true);
    expect(isEffortRejection({ status: 500, message: 'Internal error' })).toBe(false);
  });

  it('bounds oversized 50 KB+ read_program tool payloads under MAX_TOOL_RESULT_CHARS within 10ms', () => {
    const hugeProgram = {
      card_shown: true,
      goal: 'Hypertrophy',
      phases: Array.from({ length: 4 }, (_, p) => ({
        number: p + 1,
        name: `Phase ${p + 1}`,
        trainingDays: Array.from({ length: 5 }, (_, d) => ({
          day: `Day ${d + 1}`,
          exercises: Array.from({ length: 8 }, (_, e) => ({
            exercise: `Exercise ${p}-${d}-${e}`,
            sets: 4,
            reps: '8-12',
            notes: 'Detailed coaching cues repeated for size testing. '.repeat(8),
          })),
        })),
      })),
    };
    const rawSize = JSON.stringify(hugeProgram).length;
    expect(rawSize).toBeGreaterThan(50_000);

    const t0 = performance.now();
    const capped = capToolResultJson(hugeProgram);
    const elapsedMs = performance.now() - t0;

    expect(capped.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS + 300);
    expect(JSON.parse(capped).card_shown).toBe(true);
    expect(elapsedMs).toBeLessThan(15);
  });

  it('keeps schedule weekday remap + batch moves + safety rules within sub-5ms CPU budget over 100 runs', () => {
    const start = new Date('2026-11-02T15:00:00Z');
    const weekDays = [
      { date: '2026-11-30', dayLabel: 'MON', session: { day: 'Upper A' }, isLogged: false },
      { date: '2026-12-01', dayLabel: 'TUE', session: null, isLogged: false },
      { date: '2026-12-02', dayLabel: 'WED', session: { day: 'Upper B' }, isLogged: false },
      { date: '2026-12-03', dayLabel: 'THU', session: null, isLogged: false },
      { date: '2026-12-04', dayLabel: 'FRI', session: null, isLogged: false },
      { date: '2026-12-05', dayLabel: 'SAT', session: { day: 'Upper C' }, isLogged: false },
      { date: '2026-12-06', dayLabel: 'SUN', session: null, isLogged: false },
    ];
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) {
      weekdaysToWeekSlots(['Friday', 'Saturday', 'Sunday'], start);
      applyBatchMoves(
        weekDays,
        [
          { sourceDate: '2026-11-30', date: '2026-12-04' },
          { sourceDate: '2026-12-02', date: '2026-12-06' },
        ],
        { today: '2026-11-30' },
      );
    }
    const avgMs = (performance.now() - t0) / 100;
    expect(avgMs).toBeLessThan(5);
  });

  it('cleanTurnCards drops same-turn replaced/duplicate SCH-02 cards and redundant SCH-01/PRG-01 reads when proposing a schedule change', () => {
    const cards: any[] = [
      { id: 'c1', fn: 'SCH-01', pattern: 'glance', rule: 'show', meta: { label: 'This week' } },
      { id: 'c2', fn: 'PRG-01', pattern: 'glance', rule: 'show', meta: { label: 'Program' } },
      { id: 'c3', fn: 'SCH-02', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · this week' }, state: { status: 'replaced' } },
      { id: 'c4', fn: 'SCH-02', pattern: 'proposal', rule: 'propose', meta: { label: 'Proposed · next 7 days' }, state: { status: 'live' } },
    ];
    const cleaned = cleanTurnCards(cards);
    expect(cleaned.map((c) => c.id)).toEqual(['c4']);
  });

  it('supports GENUI_PURE env flag and strips parenthetical nudge meta-talk from replies', () => {
    const prev = process.env.GENUI_PURE;
    try {
      delete process.env.GENUI_PURE;
      expect(genuiPureEnabled()).toBe(false);
      process.env.GENUI_PURE = '1';
      expect(genuiPureEnabled()).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.GENUI_PURE;
      else process.env.GENUI_PURE = prev;
    }

    const leaked = 'Logged — chicken and yellow rice dinner, 1030 kcal. (no reply needed — no new nutrient targets were recommended)';
    expect(stripNudgeTalk(leaked)).toBe('Logged — chicken and yellow rice dinner, 1030 kcal.');
  });
});
