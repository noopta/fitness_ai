// The fact ledger. Every tool call in an engine run gets a receipt; what the
// tool returned is kept under that receipt for the length of the run. The
// message the model proposes may only state numbers, names, times and prices
// by pointing at a field of a receipt (slots.ts), so a fact that no tool
// returned cannot reach the user.
//
// Tools that return choices (places, meals) return one joined record per
// option, each with a recordId. A message about one option takes all of that
// option's facts from the same record, so one place's name is never paired
// with another's closing time or another item's protein.

export interface LedgerEntry { receiptId: string; toolName: string; args: Record<string, unknown>; result: unknown; at: string }

export interface TapeEntry { toolName: string; args: Record<string, unknown>; responseJson: string; receiptId: string; /** The call failed; responseJson holds the error text. Never a fact. */ error?: boolean }

export class FactLedger {
  private entries = new Map<string, LedgerEntry>();
  private order: string[] = [];
  private counter = 0;
  /** Calls that failed. Kept for the tape only: they have no receipt and cannot be cited. */
  private failed: TapeEntry[] = [];

  addError(toolName: string, args: Record<string, unknown>, message: string): void {
    this.failed.push({ toolName, args, responseJson: JSON.stringify(message.slice(0, 200)), receiptId: '', error: true });
  }

  /** Record a tool result; returns its receipt id ("r1", "r2", …). */
  add(toolName: string, args: Record<string, unknown>, result: unknown, at: Date, receiptId?: string): string {
    let id = receiptId;
    if (!id) { do { id = `r${++this.counter}`; } while (this.entries.has(id)); }
    this.entries.set(id, { receiptId: id, toolName, args, result, at: at.toISOString() });
    this.order.push(id);
    return id;
  }

  get(receiptId: string): LedgerEntry | null { return this.entries.get(receiptId) ?? null; }
  all(): LedgerEntry[] { return this.order.map((id) => this.entries.get(id)!); }

  /** The tape stored with a shadow run and replayed later. */
  tape(): TapeEntry[] { return [...this.all().map((e) => ({ toolName: e.toolName, args: e.args, responseJson: JSON.stringify(e.result ?? null), receiptId: e.receiptId })), ...this.failed]; }
}

/** An array whose items are joined option records. */
const isRecordList = (v: unknown): v is Array<Record<string, unknown>> => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === 'object' && typeof (x as any).recordId === 'string');

/** Find the record with this id anywhere in a tool result (options lists are one or two levels deep). */
export function findRecord(result: unknown, recordId: string, depth = 0): Record<string, unknown> | null {
  if (!result || typeof result !== 'object' || depth > 3) return null;
  if (isRecordList(result)) return result.find((r) => r.recordId === recordId) ?? null;
  if (Array.isArray(result)) return null;
  for (const v of Object.values(result as Record<string, unknown>)) {
    const hit = findRecord(v, recordId, depth + 1);
    if (hit) return hit;
  }
  return null;
}

export type Resolved = { ok: true; value: unknown } | { ok: false; error: string };

/**
 * Read `field` ("a.b.c", "items[0].name") out of a value. Indexing into a
 * list of option records by position is refused: those are addressed by
 * recordId, so the binding says which option it is about.
 */
export function readPath(root: unknown, field: string): Resolved {
  if (typeof field !== 'string' || !field.trim() || field.length > 120) return { ok: false, error: 'bad_field' };
  const parts = field.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur: unknown = root;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return { ok: false, error: `no_field:${field}` };
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') return { ok: false, error: 'bad_field' };
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(p)) return { ok: false, error: `no_field:${field}` };
      if (isRecordList(cur)) return { ok: false, error: 'index_into_records' };
      cur = cur[Number(p)];
    } else {
      if (!Object.prototype.hasOwnProperty.call(cur, p)) return { ok: false, error: `no_field:${field}` };
      cur = (cur as Record<string, unknown>)[p];
    }
  }
  if (cur === undefined || cur === null) return { ok: false, error: `empty_field:${field}` };
  if (typeof cur === 'object') return { ok: false, error: `not_a_value:${field}` };
  return { ok: true, value: cur };
}
