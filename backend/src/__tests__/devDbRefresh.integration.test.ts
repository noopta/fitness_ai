// scripts/dev-db/refresh.sh over a fixture "prod" database built from the
// real schema: identities, logins, push tokens, payment ids and one-time
// codes are scrubbed; training data stays; a real address hiding in free
// text stops the refresh; the prod file is never written.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, statSync, existsSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';

const dir = mkdtempSync(join(tmpdir(), 'dev-db-'));
const prod = join(dir, 'prod.db');
const out = join(dir, 'dev-sandbox.db');
const login = join(dir, 'login');
const sql = (db: string, q: string) => execSync(`sqlite3 ${JSON.stringify(db)}`, { input: q }).toString().trim();
// A stand-in for systemctl: logs each call, and says the service is active when DEV_ACTIVE=1.
// Never the real one: refresh.sh stops and starts fitness-ai-dev.service.
const calls = join(dir, 'systemctl.log');
const stub = join(dir, 'systemctl');
writeFileSync(stub, `#!/bin/sh\necho "$*" >> ${JSON.stringify(calls)}\n[ "$1" = is-active ] && [ "$DEV_ACTIVE" != 1 ] && exit 3\nexit 0\n`);
chmodSync(stub, 0o755);
const refresh = (env: Record<string, string> = {}) => spawnSync('bash', ['scripts/dev-db/refresh.sh', prod, out], { env: { ...process.env, DEV_LOGIN_FILE: login, DEV_SYSTEMCTL: stub, DEV_ACTIVE: '0', DEPLOY_CONF: '/nonexistent', ...env }, encoding: 'utf8' });
const callLog = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []);
const md5 = (f: string) => createHash('md5').update(readFileSync(f)).digest('hex');

beforeAll(() => {
  execSync('./node_modules/.bin/prisma db push --skip-generate --schema prisma/schema.prisma', { env: { ...process.env, DATABASE_URL: `file:${prod}` }, stdio: 'ignore' });
  sql(prod, `
    INSERT INTO User (id, email, name, hashedPassword, appleId, expoPushToken, stripeCustomerId) VALUES
      ('u1-aaaa-bbbb', 'real.person@gmail.com', 'Real Person', '$2a$12$hash', 'apple-001', 'ExponentPushToken[abc]', 'cus_LIVE123');
    INSERT INTO BlogSubscriber (id, email, addedBy) VALUES ('b1', 'reader@outlook.com', 'founder@gmail.com');
    INSERT INTO PasswordResetCode (id, email, codeHash, expiresAt) VALUES ('p1', 'real.person@gmail.com', 'h', '2030-01-01');
    INSERT INTO BodyWeightLog (id, userId, date, weightKg) VALUES ('w1', 'u1-aaaa-bbbb', '2026-11-01', 81.5);
    -- Two of each unique Stripe id: the scrub must keep them distinct.
    INSERT INTO AffiliateCommission (id, affiliateId, stripeSubscriptionId, stripeInvoiceId, stripeCustomerId, originalAmountCents, commissionCents) VALUES
      ('ac1', 'a1', 'sub_LIVE1', 'in_LIVE1', 'cus_LIVE1', 1299, 260), ('ac2', 'a1', 'sub_LIVE2', 'in_LIVE2', 'cus_LIVE2', 1299, 260);
    -- Join codes, claim tokens and a third party's health notes.
    INSERT INTO InstitutionInvite (id, institutionId, invitedByUserId, expiresAt, token, shortCode) VALUES ('ii1', 'i1', 'u1-aaaa-bbbb', '2030-01-01', 'tok-live-1', 'JOIN42');
    INSERT INTO PtProspect (id, practiceId, importId, nameKey, name, injuries, notes, inviteToken) VALUES ('pp1', 'pr1', 'im1', 'jane doe', 'Jane Doe', 'torn ACL 2024', 'prefers mornings', 'claim-live-1');
    -- A private chat photo's prod storage key and a live Stripe hosted invoice link.
    INSERT INTO ChatPhoto (id, userId, blobKey, mimeType, kind) VALUES ('ph1', 'u1-aaaa-bbbb', 'chat/u1/bloodwork-2026.jpg', 'image/jpeg', 'bloodwork');
    INSERT INTO PtPayment (id, practiceId, kind, stripeId, amountDueCents, currency, status, hostedUrl) VALUES ('py1', 'pr1', 'invoice', 'in_LIVE9', 5000, 'usd', 'open', 'https://invoice.stripe.com/i/acct_live/live_link');
    -- Trainers' words about clients, the uploaded roster, and a quarantined video's storage path.
    INSERT INTO PtNote (id, practiceId, trainerId, clientId, body) VALUES ('n1', 'pr1', 'u1-aaaa-bbbb', 'c1', 'Jane: knee still swollen after the fall');
    INSERT INTO PtReport (id, practiceId, clientId, trainerId, month, narrative, statsJson) VALUES ('rp1', 'pr1', 'c1', 'u1-aaaa-bbbb', '2026-11', 'Jane missed 3 sessions (surgery)', '{}');
    INSERT INTO PtNotification (id, practiceId, trainerId, eventType, tier, title, body, sourceKey, at) VALUES ('nt1', 'pr1', 'u1-aaaa-bbbb', 'checkin', 'info', 'Jane Doe checked in', 'Pain 6/10 today', 'k1', '2026-11-01');
    INSERT INTO PtImport (id, practiceId, trainerId, fileName, sheetsJson, mappingJson) VALUES ('im1', 'pr1', 'u1-aaaa-bbbb', 'Jane-Doe-clients.xlsx', '[{"rows":[["Jane Doe","555-0100","torn ACL"]]}]', '{}');
    INSERT INTO ContentFlag (id, surface, excerpt, categories) VALUES ('cf1', 'form_video', 'gs://axiom-form-videos-prod/quarantine/abc.mp4', 'nudity');
    INSERT INTO PtClientLink (id, practiceId, clientId, tokenHash, tokenCipher, createdById) VALUES ('cl1', 'pr1', 'c1', 'hash-live', 'cipher-live', 'u1-aaaa-bbbb');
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

  it("gives each unique Stripe id its own scrubbed value (two commissions don't collide)", () => {
    expect(sql(out, 'SELECT stripeInvoiceId FROM AffiliateCommission ORDER BY id').split('\n')).toEqual(['dev_scrubbed_inv_1', 'dev_scrubbed_inv_2']);
    expect(sql(out, "SELECT count(*) FROM AffiliateCommission WHERE stripeSubscriptionId LIKE 'sub_LIVE%' OR stripeCustomerId LIKE 'cus_LIVE%'")).toBe('0');
  });

  it('leaves no prod storage key on chat photos and no live Stripe hosted invoice link', () => {
    expect(sql(out, "SELECT blobKey FROM ChatPhoto WHERE id='ph1'")).toBe('dev-scrubbed/ph1');
    expect(sql(out, "SELECT COALESCE(hostedUrl, 'null') FROM PtPayment WHERE id='py1'")).toBe('null');
  });
  it("removes join codes, claim tokens and third parties' names and health notes", () => {
    expect(sql(out, "SELECT token <> 'tok-live-1', shortCode FROM InstitutionInvite")).toBe('1|DEV1');
    expect(sql(out, 'SELECT name, nameKey, injuries IS NULL, notes IS NULL, inviteToken <> \'claim-live-1\' FROM PtProspect')).toBe('Prospect 1|prospect 1|1|1|1');
    expect(sql(out, "SELECT tokenHash <> 'hash-live', tokenCipher FROM PtClientLink")).toBe('1|');
  });

  it('with the dev API running: stops it, clears the old WAL, swaps, starts it again', () => {
    rmSync(calls, { force: true });
    writeFileSync(`${out}-wal`, 'old journal'); writeFileSync(`${out}-shm`, 'old index');
    const r = refresh({ DEV_ACTIVE: '1' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(callLog()).toEqual(['is-active --quiet fitness-ai-dev.service', 'stop fitness-ai-dev.service', 'start fitness-ai-dev.service']);
    expect(existsSync(`${out}-wal`) || existsSync(`${out}-shm`)).toBe(false);
  });

  it('starts the dev API again if the swap fails after stopping it', () => {
    rmSync(calls, { force: true });
    mkdirSync(`${out}-wal/blocker`, { recursive: true }); // rm -f can't remove a directory: the swap fails
    const r = refresh({ DEV_ACTIVE: '1' });
    rmSync(`${out}-wal`, { recursive: true, force: true });
    expect(r.status).not.toBe(0);
    expect(callLog()).toEqual(['is-active --quiet fitness-ai-dev.service', 'stop fitness-ai-dev.service', 'start fitness-ai-dev.service']);
  });

  it('adds one dev login, password only in a 600 file', () => {
    expect(sql(out, "SELECT tier, emailVerified FROM User WHERE email='dev@axiom.local'")).toBe('pro|1');
    expect(statSync(login).mode & 0o777).toBe(0o600);
    const pass = readFileSync(login, 'utf8').match(/password=(\S+)/)![1];
    const hash = sql(out, "SELECT hashedPassword FROM User WHERE email='dev@axiom.local'");
    expect(bcrypt.compareSync(pass, hash)).toBe(true);
    expect(r_stdout_has_no_password(pass)).toBe(true);
  });

  it('refuses, and leaves the old copy AND the password that works with it, when a real address hides in free text', () => {
    const good = md5(out);
    const pass = readFileSync(login, 'utf8');
    sql(prod, "INSERT INTO DirectConversation (id, participantAId, participantBId) VALUES ('c1', 'u1-aaaa-bbbb', 'u1-aaaa-bbbb'); INSERT INTO Message (id, conversationId, senderId, body) VALUES ('m1', 'c1', 'u1-aaaa-bbbb', 'email me at hidden.person@yahoo.com');");
    const r = refresh();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/refused: 1 distinct real-looking email/);
    expect(r.stdout).not.toContain('hidden.person');
    expect(md5(out)).toBe(good);
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(login, 'utf8')).toBe(pass);
    const hash = sql(out, "SELECT hashedPassword FROM User WHERE email='dev@axiom.local'");
    expect(bcrypt.compareSync(pass.match(/password=(\S+)/)![1], hash)).toBe(true);
  });

  it('catches an address at any domain, not just common ones, and ignores file names', () => {
    sql(prod, "UPDATE Message SET body = 'see logo@2x.png' WHERE id = 'm1'");
    expect(refresh().status).toBe(0);
    sql(prod, "UPDATE Message SET body = 'write to prof.smith@state.edu' WHERE id = 'm1'");
    const r = refresh();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/refused: 1 distinct real-looking email/);
    sql(prod, "DELETE FROM Message WHERE id = 'm1'");
  });

  it("scrubs trainers' notes, reports, notifications, the uploaded roster, and quarantined video paths", () => {
    expect(sql(out, "SELECT body FROM PtNote WHERE id='n1'")).toBe('[scrubbed]');
    expect(sql(out, "SELECT narrative FROM PtReport WHERE id='rp1'")).toBe('[scrubbed]');
    expect(sql(out, "SELECT title || '|' || body FROM PtNotification WHERE id='nt1'")).toBe('[scrubbed]|[scrubbed]');
    expect(sql(out, "SELECT fileName || '|' || sheetsJson FROM PtImport WHERE id='im1'")).toBe('scrubbed.xlsx|[]');
    expect(sql(out, "SELECT excerpt FROM ContentFlag WHERE id='cf1'")).toBe('');
  });

  it('with no output path, writes to DEV_REPO_DIR (the deployed checkout), and keeps the dev user as owner', () => {
    const repo = mkdtempSync(join(tmpdir(), 'devrepo-'));
    mkdirSync(join(repo, 'backend', 'prisma'), { recursive: true });
    const chownLog = join(repo, 'chown.log');
    const chown = join(repo, 'chown.sh');
    writeFileSync(chown, `#!/bin/sh\necho "$@" >> ${chownLog}\n`); chmodSync(chown, 0o755);
    const r = spawnSync('bash', ['scripts/dev-db/refresh.sh', prod], { env: { ...process.env, DEV_LOGIN_FILE: login, DEV_SYSTEMCTL: stub, DEV_ACTIVE: '0', DEV_REPO_DIR: repo, DEV_RUN_AS: 'axiomdev', DEV_CHOWN: chown, DEPLOY_CONF: '/nonexistent' }, encoding: 'utf8' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(existsSync(join(repo, 'backend', 'prisma', 'dev-sandbox.db'))).toBe(true);
    expect(readFileSync(chownLog, 'utf8').trim()).toBe(`axiomdev:axiomdev ${join(repo, 'backend', 'prisma', 'dev-sandbox.db')}`);
    rmSync(repo, { recursive: true, force: true });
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
