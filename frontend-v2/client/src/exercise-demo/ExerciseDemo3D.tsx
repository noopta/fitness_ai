// The 3D demo with its controls, for the web app. Load it lazily: it brings
// three.js with it. `onFail` when it can't be shown (no WebGL, no data), so the
// caller can go back to the video.

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { demoPress, demoView, type DemoEvent, type DemoPress, type DemoSex, type ExerciseDemo } from '@axiom/exercise-demo';
import { openStage, type DemoStage } from './stage';

type Ready = Extract<DemoEvent, { type: 'ready' }>;

function Chip({ on, tone = 'plain', onClick, children }: { on: boolean; tone?: 'plain' | 'bad' | 'good'; onClick: () => void; children: string }) {
  const picked = tone === 'bad' ? 'bg-red-600 text-white border-red-600' : tone === 'good' ? 'bg-green-600 text-white border-green-600' : 'bg-foreground text-background border-foreground';
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${on ? picked : 'border-border text-muted-foreground hover:bg-muted'}`}>
      {children}
    </button>
  );
}

export default function ExerciseDemo3D({ demo, sex, onFail }: { demo: ExerciseDemo; sex: DemoSex; onFail: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<DemoStage | null>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [view, setView] = useState(() => demoView(sex));
  const now = useRef(view);

  const press = (p: DemoPress) => {
    const next = demoPress(now.current, p);
    now.current = next.view;
    setView(next.view);
    next.commands.forEach((c) => stage.current?.run(c));
  };
  const fail = useRef(onFail);
  fail.current = onFail;
  const onEvent = useRef<(e: DemoEvent) => void>(() => {});
  onEvent.current = (e) => {
    if (e.type === 'ready') setReady(e);
    else if (e.type === 'muscle') press({ muscle: e.index });
    else fail.current();
  };

  useEffect(() => {
    let s: DemoStage;
    try { s = openStage(canvas.current!, (e) => onEvent.current(e)); } catch { fail.current(); return; }
    stage.current = s;
    now.current = demoView(sex);
    setView(now.current);
    setReady(null);
    void s.show({ id: demo.id, sex });
    return () => { s.dispose(); stage.current = null; };
  }, [demo.id, sex]);

  return (
    <div>
      <div className="relative h-72 rounded-xl overflow-hidden bg-zinc-100">
        <canvas ref={canvas} className="block w-full h-full cursor-grab active:cursor-grabbing" role="img" aria-label={`3D demonstration of ${demo.name}`} />
        {!ready && <div className="absolute inset-0 grid place-items-center"><Loader2 className="h-5 w-5 animate-spin text-zinc-400" /></div>}
      </div>
      {ready && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Muscles">
            {ready.muscles.map((m, i) => <Chip key={i} on={view.muscle === i + 1} onClick={() => press({ muscle: i + 1 })}>{m.name}</Chip>)}
          </div>
          {ready.mistakes.length > 0 && (
            <div>
              <p className="text-xs text-muted-foreground mb-1.5">Common mistakes</p>
              <div className="flex flex-wrap gap-1.5">
                {ready.mistakes.map((m) => <Chip key={m.id} on={view.mistake === m.id} tone={view.wrong ? 'bad' : 'good'} onClick={() => press({ mistake: m.id })}>{m.label}</Chip>)}
              </div>
              {view.mistake && (
                <div className="mt-2 flex gap-1.5" role="group" aria-label="Compare">
                  <Chip on={view.wrong} tone="bad" onClick={() => press({ wrong: true })}>The mistake</Chip>
                  <Chip on={!view.wrong} tone="good" onClick={() => press({ wrong: false })}>Done right</Chip>
                </div>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Chip on={view.slow} onClick={() => press({ slow: !view.slow })}>Slow motion</Chip>
            <Chip on={view.sex === 'male'} onClick={() => press({ sex: 'male' })}>Male</Chip>
            <Chip on={view.sex === 'female'} onClick={() => press({ sex: 'female' })}>Female</Chip>
          </div>
        </div>
      )}
    </div>
  );
}
