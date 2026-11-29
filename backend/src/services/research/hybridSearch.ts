// Lightweight Hybrid Retrieval (BM25 + L2-normalized Float32Array Cosine + RRF)
// Eliminates synchronous JSON.parse stalls on the Node event loop and catches
// exact domain terms, acronyms, and compounds missed by dense-only embeddings.

const BM25_K1 = 1.5;
const BM25_B = 0.75;
const RRF_K = 60;

const STOP = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'what', 'when', 'where', 'which', 'who',
  'how', 'why', 'can', 'could', 'should', 'would', 'will', 'about', 'into',
  'over', 'after', 'before', 'between', 'during', 'does', 'did', 'doing',
  'you', 'your', 'they', 'their', 'them', 'there', 'these', 'those', 'than',
  'then', 'also', 'more', 'most', 'some', 'such', 'only', 'very', 'just',
]);

/** Tokenize text for BM25 lexical matching (preserves numbers/acronyms like 5x3, bfr, b12). */
export function tokenizeLexical(text: string): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+/_-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[-_+/]+|[-_+/]+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP.has(t));
}

/** Convert an embedding array or JSON string into an L2-normalized Float32Array. */
export function toUnitFloat32(raw: string | number[]): Float32Array {
  const arr = typeof raw === 'string' ? (JSON.parse(raw) as number[]) : raw;
  const out = new Float32Array(arr.length);
  let normSq = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = Number(arr[i]) || 0;
    out[i] = v;
    normSq += v * v;
  }
  if (normSq > 0) {
    const inv = 1 / Math.sqrt(normSq);
    for (let i = 0; i < out.length; i++) out[i] *= inv;
  }
  return out;
}

/** Fast dot product for already-L2-normalized vectors. */
export function dotProduct(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i] * b[i];
  return dot;
}

/** Parse and index rows in non-blocking slices so the Node event loop stays responsive. */
export async function mapInChunks<T, R>(
  items: T[],
  fn: (item: T, idx: number) => R,
  chunkSize = 200,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  for (let i = 0; i < items.length; i += chunkSize) {
    const end = Math.min(items.length, i + chunkSize);
    for (let j = i; j < end; j++) out[j] = fn(items[j], j);
    if (end < items.length) await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return out;
}

export interface IndexedDoc<T> {
  item: T;
  vec: Float32Array;
  tf: Map<string, number>;
  dl: number;
}

export interface HybridIndex<T> {
  docs: IndexedDoc<T>[];
  df: Map<string, number>;
  avgdl: number;
}

/** Build a combined Float32 vector + BM25 index over arbitrary records. */
export async function buildHybridIndex<T>(
  rows: T[],
  getEmbedding: (r: T) => string | number[],
  getText: (r: T) => string,
): Promise<HybridIndex<T>> {
  const df = new Map<string, number>();
  let totalLen = 0;

  const docs = await mapInChunks(rows, (item) => {
    const vec = toUnitFloat32(getEmbedding(item));
    const tokens = tokenizeLexical(getText(item));
    const tf = new Map<string, number>();
    for (const tok of tokens) tf.set(tok, (tf.get(tok) ?? 0) + 1);
    for (const uniq of tf.keys()) df.set(uniq, (df.get(uniq) ?? 0) + 1);
    totalLen += tokens.length;
    return { item, vec, tf, dl: tokens.length };
  });

  return {
    docs,
    df,
    avgdl: docs.length ? totalLen / docs.length : 1,
  };
}

/** Score a single query against a BM25 document term-frequency map. */
export function bm25Score(
  queryTokens: string[],
  tf: Map<string, number>,
  dl: number,
  N: number,
  df: Map<string, number>,
  avgdl: number,
): number {
  if (!queryTokens.length || N === 0 || dl === 0) return 0;
  let score = 0;
  const norm = BM25_K1 * (1 - BM25_B + BM25_B * (dl / Math.max(1, avgdl)));
  for (const q of queryTokens) {
    const freq = tf.get(q);
    if (!freq) continue;
    const docFreq = df.get(q) ?? 0;
    const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
    score += idf * ((freq * (BM25_K1 + 1)) / (freq + norm));
  }
  return score;
}

export interface HybridHit<T> {
  item: T;
  vectorScore: number;
  bm25Score: number;
  rrfScore: number;
}

/**
 * Hybrid search fusing dense cosine similarity and BM25 lexical matching via
 * Reciprocal Rank Fusion (RRF). Dense score is preserved on each hit so
 * callers can apply minimum relevance thresholds or blend exact lexical matches.
 */
export function queryHybridIndex<T>(
  index: HybridIndex<T>,
  query: string,
  queryVec: number[] | Float32Array,
  topK: number,
  opts: { poolSize?: number } = {},
): HybridHit<T>[] {
  const N = index.docs.length;
  if (N === 0 || topK <= 0) return [];
  const qv = queryVec instanceof Float32Array ? queryVec : toUnitFloat32(queryVec);
  const qTokens = [...new Set(tokenizeLexical(query))];
  const pool = Math.min(N, opts.poolSize ?? Math.max(topK * 5, 25));

  const scored = index.docs.map((d, idx) => ({
    idx,
    vec: dotProduct(qv, d.vec),
    bm25: bm25Score(qTokens, d.tf, d.dl, N, index.df, index.avgdl),
  }));

  const byVec = [...scored].sort((a, b) => b.vec - a.vec).slice(0, pool);
  const byLex = qTokens.length
    ? scored.filter((s) => s.bm25 > 0).sort((a, b) => b.bm25 - a.bm25).slice(0, pool)
    : [];

  const rrf = new Map<number, number>();
  byVec.forEach((s, rank) => {
    rrf.set(s.idx, (rrf.get(s.idx) ?? 0) + 1 / (RRF_K + rank + 1));
  });
  byLex.forEach((s, rank) => {
    rrf.set(s.idx, (rrf.get(s.idx) ?? 0) + 1 / (RRF_K + rank + 1));
  });

  return [...rrf.entries()]
    .map(([idx, rrfScore]) => ({
      item: index.docs[idx].item,
      vectorScore: scored[idx].vec,
      bm25Score: scored[idx].bm25,
      rrfScore,
    }))
    .sort((a, b) => b.rrfScore - a.rrfScore || b.vectorScore - a.vectorScore)
    .slice(0, topK);
}
