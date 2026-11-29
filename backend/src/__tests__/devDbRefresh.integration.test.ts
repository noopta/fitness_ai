// scripts/dev-db/refresh.sh over a fixture "prod" database built from the
// real schema: identities, logins, push tokens, payment ids and one-time
// codes are scrubbed; training data stays; a real address hiding in free
// text stops the refresh; the prod file is never written.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';

const dir = mkdtempSync(join(tmpdir(), 'dev-db-'));
const prod = join(dir, 'prod.db');
const out = join(dir, 'dev-sandbox.db');
const login = join(dir, 'login');
const sql = (db: string, q: string) => execSync(`sqlite3 ${JSON.stringify(db)}`, { input: q }).toString().trim();
const refresh = () => spawnSync('bash', ['scripts/dev-db/refresh.sh', prod, out], { env: { ...process.env, DEV_LOGIN_FILE: login }, encoding: 'utf8' });
const md5 = (f: string) => createHash('md5').update(readFileSync(f)).digest('hex');

beforeAll(() => {
  execSync('./node_modules/.bin/prisma db push --skip-generate --schema prisma/schema.prisma', { env: { ...process.env, DATABASE_URL: `file:${prod}` }, stdio: 'ignore' });
  sql(prod, `
    INSERT INTO User (id, email, name, hashedPassword, appleId, expoPushToken, stripeCustomerId) VALUES
      ('u1-aaaa-bbbb', 'real.person@gmail.com', 'Real Person', '$2a$12$hash', 'apple-001', 'ExponentPushToken[abc]', 'cus_LIVE123');
    INSERT INTO BlogSubscriber (id, email, addedBy) VALUES ('b1', 'reader@outlook.com', 'founder@gmail.com');
    INSERT INTO PasswordResetCode (id, email, codeHash, expiresAt) VALUES ('p1', 'real.person@gmail.com', 'h', '2030-01-01');
    INSERT INTO BodyWeightLog (id, userId, date, weightKg) VALUES ('w1', 'u1-aaaa-bbbb', '2026-11-01', 81.5);
  `);
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('dev db refresh', () => {
  it('scrubs people and keeps their training data', () => {
    const before = md5(prod);
    const r = refresh();
    expect(r.status, r.stdout + r.stderr).toBe(0);
    lastStdout = r.stdout + r.stderr;
    expect(md5(prod)).toBe(before); // prod only read
    expect(sql(out, "SELECT email, name, hashedPassword IS NULL, appleId IS NULL, expoPushToken IS NULL, stripeCustomerId IS NULL FROM User WHERE id='u1-aaaa-bbbb'"))
      .toBe('user-u1-aaaa-bbbb@dev.invalid|Dev User u1-a|1|1|1|1');
    expect(sql(out, "SELECT email, addedBy FROM BlogSubscriber")).toMatch(/^sub-\d+@dev\.invalid\|admin@dev\.invalid$/);
    expect(sql(out, 'SELECT count(*) FROM PasswordResetCode')).toBe('0');
    expect(sql(out, "SELECT weightKg FROM BodyWeightLog WHERE userId='u1-aaaa-bbbb'")).toBe('81.5');
  });

  it('adds one dev login, password only in a 600 file', () => {
    expect(sql(out, "SELECT tier, emailVerified FROM User WHERE email='dev@axiom.local'")).toBe('pro|1');
    expect(statSync(login).mode & 0o777).toBe(0o600);
    const pass = readFileSync(login, 'utf8').match(/password=(\S+)/)![1];
    const hash = sql(out, "SELECT hashedPassword FROM User WHERE email='dev@axiom.local'");
    expect(bcrypt.compareSync(pass, hash)).toBe(true);
    expect(r_stdout_has_no_password(pass)).toBe(true);
  });

  it('refuses, and leaves the old copy, when a real address hides in free text', () => {
    const good = md5(out);
    sql(prod, "INSERT INTO DirectConversation (id, participantAId, participantBId) VALUES ('c1', 'u1-aaaa-bbbb', 'u1-aaaa-bbbb'); INSERT INTO Message (id, conversationId, senderId, body) VALUES ('m1', 'c1', 'u1-aaaa-bbbb', 'email me at hidden.person@yahoo.com');");
    const r = refresh();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/refused: 1 distinct real-looking email/);
    expect(r.stdout).not.toContain('hidden.person');
    expect(md5(out)).toBe(good);
    expect(existsSync(out)).toBe(true);
  });

  it('keeps a chosen password and seeds the dev login with mock history', () => {
    sql(prod, "DELETE FROM Message; DELETE FROM DirectConversation;");          // undo the planted leak from the previous test
    writeFileSync(login, 'email=dev@axiom.local\npassword=test123\n', { mode: 0o600 });
    const r = refresh();
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toMatch(/seeded dev@axiom\.local: \d+ workouts, \d+ meals/);
    const hash = sql(out, "SELECT hashedPassword FROM User WHERE email='dev@axiom.local'");
    expect(bcrypt.compareSync('test123', hash)).toBe(true);
    expect(Number(sql(out, "SELECT count(*) FROM WorkoutLog WHERE userId = (SELECT id FROM User WHERE email='dev@axiom.local')"))).toBeGreaterThan(20);
    expect(Number(sql(out, "SELECT count(*) FROM WorkoutLog WHERE userId = 'u1-aaaa-bbbb'"))).toBe(0);  // real users' data untouched by the seed
  });

  it('refuses to write over the prod file itself', () => {
    const r = spawnSync('bash', ['scripts/dev-db/refresh.sh', prod, prod], { encoding: 'utf8' });
    expect(r.status).toBe(2);
  });
});

let lastStdout = '';
function r_stdout_has_no_password(pass: string) { return !lastStdout.includes(pass); }
