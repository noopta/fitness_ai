// Where an approved message goes. Three sinks behind one interface:
//
//   live    the chat (an Ask card with the three exits the morning read uses:
//           act, not now, stop asking) and, when the gate allowed it, a push.
//           Recorded as a ProactiveEvent with engine "v2" so both engines
//           count against the same caps and outcomes trace to the run.
//   shadow  nothing leaves the server and no cap is consumed.
//   memory  collects deliveries for tests and scenario runs.

import { prisma } from '../db.js';
import { outboundMessagingEnabled } from '../config/runtime.js';
import type { NudgeProposal } from './tools.js';

export interface Delivery { userId: string; proposal: NudgeProposal; text: string; pushText: string | null; receipts: { verb: string; text: string }[]; runId: string | null; now: Date }
export interface DeliveryResult { eventId: string | null; posted: boolean; pushed: boolean }
export interface DeliverySink { name: 'live' | 'shadow' | 'memory'; deliver(d: Delivery): Promise<DeliveryResult> }

export const shadowSink: DeliverySink = { name: 'shadow', deliver: async () => ({ eventId: null, posted: false, pushed: false }) };

export function memorySink(): DeliverySink & { sent: Delivery[] } {
  const sent: Delivery[] = [];
  return { name: 'memory', sent, deliver: async (d) => { sent.push(d); return { eventId: null, posted: true, pushed: !!d.pushText }; } };
}

export const liveSink: DeliverySink = {
  name: 'live',
  async deliver(d) {
    const p = d.proposal;
    if (!outboundMessagingEnabled()) return { eventId: null, posted: false, pushed: false };
    const ev = await prisma.proactiveEvent.create({ data: {
      userId: d.userId, kind: p.kind, topic: p.topic, threadId: p.threadId, channel: 'chat', text: d.text,
      evidenceJson: JSON.stringify(d.receipts), engine: 'v2', runId: d.runId,
    } });
    const { checkinCard } = await import('../proactive/deliver.js');
    const { postInitiatedTurn } = await import('../agent/initiated.js');
    const card = checkinCard({ kind: p.kind === 'followup' ? 'followup' : 'checkin', topic: p.topic, threadId: p.threadId, question: d.text, primary: p.primaryReply, evidence: [], pushWhyNow: null, area: p.area === 'fuel' ? 'fuel' : 'training' }, ev.id);
    const posted = await postInitiatedTurn(d.userId, { text: d.text, cards: [card], receipts: d.receipts });
    if (!posted) {
      // Not shown, so it must not count against the cap or toward back-off.
      await prisma.proactiveEvent.update({ where: { id: ev.id }, data: { channel: 'dryrun', outcome: 'not_posted', outcomeAt: d.now } });
      return { eventId: ev.id, posted: false, pushed: false };
    }
    const saved = await prisma.agentCard.findFirst({ where: { userId: d.userId, fn: 'PRO-01' }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (saved) await prisma.proactiveEvent.update({ where: { id: ev.id }, data: { cardId: saved.id } });
    if (p.threadId) {
      const { noteRaised, appendHistory } = await import('../proactive/threads.js');
      await noteRaised(p.threadId, d.now).catch(() => {});
      await appendHistory(p.threadId, `Raised in chat: ${d.text}`, d.now).catch(() => {});
    }

    let pushed = false;
    if (d.pushText) {
      try {
        const u = await prisma.user.findUnique({ where: { id: d.userId }, select: { expoPushToken: true } });
        const { moderateText } = await import('../services/moderationService.js');
        const verdict = u?.expoPushToken ? await moderateText(d.pushText, 'push_body', d.userId).catch(() => null) : null;
        if (u?.expoPushToken && verdict?.allowed) {
          const { sendPushNotification } = await import('../services/notificationService.js');
          await sendPushNotification({ to: u.expoPushToken, title: 'Anakin', body: d.pushText });
          await prisma.proactiveEvent.create({ data: { userId: d.userId, kind: p.kind, topic: p.topic, threadId: p.threadId, cardId: saved?.id ?? null, channel: 'push', text: d.pushText, engine: 'v2', runId: d.runId } });
          pushed = true;
        }
      } catch (err: any) { console.error('[companion] push failed:', err?.message ?? err); }
    }
    return { eventId: ev.id, posted: true, pushed };
  },
};
