import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { motion, AnimatePresence } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Send, Loader2, RotateCcw } from 'lucide-react';
import { authFetch, streamCoachChat, CoachChatError, coachChatErrorMessage, type CoachReference } from '@/lib/api';
import { CoachSources, CoachUpgradeCta } from '@/components/CoachSources';
import { CoachMarkdown } from '@/components/CoachMarkdown';
import { WebAnalytics } from '@/lib/analytics';
import { MedicalDisclaimer } from '@/components/MedicalDisclaimer';
import { API_BASE_URL } from '@/lib/apiBase';
import { GENUI_WEB_ENABLED, type SurfaceActivity, type A2uiUserAction } from '@/features/genui/flag';
// Loaded on demand (CopilotKit renderer + AG-UI client are ~180 KB gzipped): only when the flag is on.
const GenUIProvider = lazy(() => import('@/features/genui/GenUI').then((m) => ({ default: m.GenUIProvider })));
const GenUISurfaces = lazy(() => import('@/features/genui/GenUI').then((m) => ({ default: m.GenUISurfaces })));

const API_BASE = API_BASE_URL;

interface Message {
  role: 'user' | 'assistant';
  content: string;
  references?: CoachReference[];
  disclaimer?: string;
  /** Cards and composed UI under this reply (AG-UI + A2UI, VITE_GENUI_ENABLED). */
  surfaces?: SurfaceActivity[];
}

const TOPIC_PILLS = [
  { label: 'Nutrition', prompt: 'Give me nutrition advice tailored to my training data and goals.' },
  { label: 'Recovery', prompt: 'How should I be managing recovery given my training history?' },
  { label: 'Programming', prompt: 'Design a programming plan based on my analysis results.' },
  { label: 'Injury Prevention', prompt: 'What injury risks should I watch for given my weakness data?' },
  { label: 'Education', prompt: 'Explain the biomechanics behind my primary weakness.' },
  { label: 'Motivation', prompt: 'Help me stay consistent and accountable to my training goals.' },
];

const STARTER_QUESTIONS = [
  'What should I focus on this week?',
  'Analyze my overall progress and weaknesses',
  'Build me a 4-week program based on my data',
  'What accessories should I prioritize?',
  'Am I recovering enough between sessions?',
  'What does my strength archetype mean?',
  'How should I adjust my nutrition for my goals?',
  'What injury risks should I watch out for?',
];

interface Props {
  initialMessages?: Message[];
  sessionCount: number;
}

// A stable default: a fresh [] per render re-ran the sync effect below forever.
const NO_MESSAGES: Message[] = [];

export function ChatTab({ initialMessages = NO_MESSAGES, sessionCount }: Props) {
  const [, navigate] = useLocation();
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [resetting, setResetting] = useState(false);
  // Backend refused the turn with 403 pro_required → show the upgrade CTA.
  const [proRequired, setProRequired] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Sync from the server's copy only when its content changes. The coach page
  // maps a new array on every render, which used to wipe a reply mid-stream.
  const initialKey = initialMessages.map(m => `${m.role}\u0000${m.content}`).join('\u0001');
  useEffect(() => {
    setMessages(initialMessages);
  }, [initialKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // A tap on a composed card: the server turns it into the next turn (the button's label as the message).
  async function sendAction(action: A2uiUserAction) {
    if (sending) return;
    setMessages(prev => [...prev, { role: 'assistant', content: '' }]);
    setSending(true);
    try { await streamTurn({ action }); }
    catch (err: any) { toast.error(coachChatErrorMessage(err)); setMessages(prev => prev.slice(0, -1)); }
    finally { setSending(false); }
  }

  const appendText = (chunk: string) => setMessages(prev => {
    const updated = [...prev];
    const last = updated[updated.length - 1];
    updated[updated.length - 1] = { ...last, role: 'assistant', content: last.content + chunk };
    return updated;
  });
  const appendSurface = (sfc: SurfaceActivity) => setMessages(prev => {
    const updated = [...prev];
    const last = updated[updated.length - 1];
    const rest = (last.surfaces ?? []).filter(x => x.surfaceId !== sfc.surfaceId);
    updated[updated.length - 1] = { ...last, surfaces: [...rest, sfc] };
    return updated;
  });
  // The server's final reply wins over what streamed: it can retract or rewrite streamed text.
  const setFinalText = (reply: string) => setMessages(prev => {
    const updated = [...prev];
    const last = updated[updated.length - 1];
    if (last?.role === 'assistant' && reply.trim() && last.content !== reply) updated[updated.length - 1] = { ...last, content: reply };
    return updated;
  });
  const streamTurn = async (o: { message?: string; action?: A2uiUserAction }) => {
    const { streamCoachAgui } = await import('@/features/genui/agui');
    return streamCoachAgui({ ...o, onText: appendText, onSurface: appendSurface, onFinal: setFinalText });
  };

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    WebAnalytics.coachMessageSent(trimmed.length);

    const history = messages.map(m => ({ role: m.role, content: m.content }));
    setMessages(prev => [...prev, { role: 'user', content: trimmed }, { role: 'assistant', content: '' }]);
    setInput('');
    setSending(true);

    try {
      // Tries the agentic Anakin stream, falls back to the classic coach for
      // non-allowlisted users. Both formats handled inside the helper. The
      // AG-UI path falls back the same way when the agent isn't available (404).
      const classic = () => streamCoachChat({
        message: trimmed,
        history,
        onChunk: (chunk) => {
          setMessages(prev => {
            const updated = [...prev];
            updated[updated.length - 1] = { role: 'assistant', content: updated[updated.length - 1].content + chunk };
            return updated;
          });
        },
        onReferences: (references, disclaimer) => {
          setMessages(prev => {
            const updated = [...prev];
            const last = updated[updated.length - 1];
            if (last?.role === 'assistant') updated[updated.length - 1] = { ...last, references, disclaimer };
            return updated;
          });
        },
      });
      if (GENUI_WEB_ENABLED) {
        try { await streamTurn({ message: trimmed }); }
        catch (err: any) {
          if (err?.name !== 'AgentUnavailableError') throw err;
          await classic();
        }
      } else await classic();
      setProRequired(false);
    } catch (err: any) {
      if (err instanceof CoachChatError && err.proRequired) setProRequired(true);
      // 503 limit_unavailable → "try again in a moment"; 403 → upgrade copy.
      toast.error(coachChatErrorMessage(err));
      setMessages(prev => prev.slice(0, -2)); // remove both user + empty assistant
      setInput(trimmed);
    } finally {
      setSending(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }

  async function handleReset() {
    if (!confirm('Reset your conversation? This cannot be undone.')) return;
    setResetting(true);
    try {
      await authFetch(`${API_BASE}/coach/thread`, { method: 'DELETE' });
      setMessages([]);
      toast.success('Conversation reset');
    } catch {
      toast.error('Failed to reset');
    } finally {
      setResetting(false);
    }
  }

  const body = (
    <div className="flex flex-col h-full">
      {/* Topic pills */}
      <div className="flex flex-wrap gap-2 px-4 py-3 border-b bg-muted/20">
        {TOPIC_PILLS.map(pill => (
          <button
            key={pill.label}
            onClick={() => sendMessage(pill.prompt)}
            className="rounded-full border bg-background px-3 py-1 text-xs font-medium hover:bg-primary/10 hover:border-primary/30 hover:text-primary transition-colors"
          >
            {pill.label}
          </button>
        ))}
        {messages.length > 0 && (
          <button
            onClick={handleReset}
            disabled={resetting}
            className="ml-auto rounded-full border bg-background px-3 py-1 text-xs font-medium text-muted-foreground hover:bg-destructive/10 hover:border-destructive/30 hover:text-destructive transition-colors flex items-center gap-1"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        )}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-6 space-y-4">
        {messages.length === 0 && !sending && (
          <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="max-w-2xl mx-auto">
            <MedicalDisclaimer className="mb-3 text-center" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {STARTER_QUESTIONS.map(q => (
                <button
                  key={q}
                  onClick={() => sendMessage(q)}
                  className="text-left rounded-xl border bg-background p-3 text-sm hover:bg-muted/50 hover:border-primary/30 transition-colors"
                >
                  <span className="text-primary mr-1.5">→</span>
                  {q}
                </button>
              ))}
            </div>
          </motion.div>
        )}

        <AnimatePresence initial={false}>
          {messages.map((msg, i) => {
            const isLastEmptyAssistant = i === messages.length - 1 && msg.role === 'assistant' && msg.content === '' && sending;
            return (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div className={`max-w-[85%] rounded-2xl px-4 py-3 ${msg.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted/60 border'}`}>
                  {msg.role === 'assistant' ? (
                    isLastEmptyAssistant ? (
                      <div className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-muted-foreground/40 animate-bounce [animation-delay:0ms]" />
                        <span className="h-2 w-2 rounded-full bg-muted-foreground/40 animate-bounce [animation-delay:150ms]" />
                        <span className="h-2 w-2 rounded-full bg-muted-foreground/40 animate-bounce [animation-delay:300ms]" />
                      </div>
                    ) : (
                      <>
                        <CoachMarkdown content={msg.content} />
                        <CoachSources references={msg.references} disclaimer={msg.disclaimer} />
                        {GENUI_WEB_ENABLED ? <GenUISurfaces surfaces={msg.surfaces} /> : null}
                      </>
                    )
                  ) : (
                    <p className="text-sm leading-relaxed">{msg.content}</p>
                  )}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>

        {proRequired && (
          <div className="max-w-md mx-auto">
            <CoachUpgradeCta />
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className="border-t bg-background p-4">
        <div className="max-w-3xl mx-auto flex items-end gap-3">
          <textarea
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(input); } }}
            placeholder="Ask Anakin anything… (Enter to send)"
            rows={1}
            disabled={sending}
            className="flex-1 resize-none rounded-xl border bg-muted/30 px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-50 min-h-[48px] max-h-40"
            style={{ height: 'auto' }}
            onInput={e => {
              const t = e.currentTarget;
              t.style.height = 'auto';
              t.style.height = Math.min(t.scrollHeight, 160) + 'px';
            }}
          />
          <Button
            onClick={() => sendMessage(input)}
            disabled={sending || !input.trim()}
            size="icon"
            className="rounded-xl h-12 w-12 shrink-0"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
        <p className="text-center text-[10px] text-muted-foreground mt-2">
          AI Coach has full context of your {sessionCount} analysis session{sessionCount !== 1 ? 's' : ''}
        </p>
        {messages.length > 0 && messages.length <= 2 && <MedicalDisclaimer className="text-center mt-1" />}
      </div>
    </div>
  );
  return GENUI_WEB_ENABLED ? <Suspense fallback={body}><GenUIProvider onAction={(a) => void sendAction(a)} onSend={(text) => void sendMessage(text)} onNavigate={navigate}>{body}</GenUIProvider></Suspense> : body;
}
