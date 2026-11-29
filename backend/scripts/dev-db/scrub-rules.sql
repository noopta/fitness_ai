-- Scrub rules for the dev copy of the production database.
-- Applied by scripts/dev-db/refresh.sh to a fresh .backup copy, never to prod.
-- Keeps training, nutrition and chat data (what dev work needs) and removes
-- what identifies, contacts, charges or authenticates a real person.
-- `?` lines are optional: refresh.sh skips a rule whose table/column is absent.
-- One statement per line: refresh.sh runs each non-comment line on its own.

-- People: no real emails, names, logins, store or push identities.
UPDATE User SET email = 'user-' || id || '@dev.invalid' WHERE email IS NOT NULL; -- full id: email is unique
UPDATE User SET name = 'Dev User ' || substr(id, 1, 4) WHERE name IS NOT NULL;
UPDATE User SET hashedPassword = NULL, googleId = NULL, appleId = NULL, expoPushToken = NULL;
UPDATE User SET stripeCustomerId = NULL, appleOriginalTransactionId = NULL, googlePurchaseToken = NULL;

-- One-time codes and sign-in links: gone.
DELETE FROM EmailVerificationCode;
DELETE FROM PasswordResetCode;

-- Contact details elsewhere.
UPDATE BlogSubscriber SET email = 'sub-' || rowid || '@dev.invalid', addedBy = CASE WHEN addedBy IS NOT NULL THEN 'admin@dev.invalid' END;
-- Join codes and claim links are credentials: a real one would let anyone join a real practice on dev.
UPDATE InstitutionInvite SET email = CASE WHEN email IS NOT NULL THEN 'invite-' || rowid || '@dev.invalid' END, token = lower(hex(randomblob(16))), shortCode = CASE WHEN shortCode IS NOT NULL THEN 'DEV' || rowid END;
UPDATE UserInvite SET code = 'dev-' || rowid;
-- Trainers' prospects and leads are third parties: no names, contact details, injuries or notes.
UPDATE PtProspect SET email = CASE WHEN email IS NOT NULL THEN 'prospect-' || rowid || '@dev.invalid' END, phone = NULL, name = 'Prospect ' || rowid, nameKey = 'prospect ' || rowid, injuries = NULL, notes = NULL, inviteToken = CASE WHEN inviteToken IS NOT NULL THEN lower(hex(randomblob(16))) END;
UPDATE PtLead SET email = CASE WHEN email IS NOT NULL THEN 'lead-' || rowid || '@dev.invalid' END, phone = NULL, name = 'Lead ' || rowid, notes = NULL;
UPDATE PtClientProfile SET contactEmail = NULL, contactPhone = NULL;
UPDATE PtClientLink SET tokenHash = lower(hex(randomblob(16))), tokenCipher = ''; -- tokenCipher is required: empty, not NULL
UPDATE CoachBetaSignup SET email = 'beta-' || rowid || '@dev.invalid', socialHandle = NULL, ip = NULL;
UPDATE AffiliateSelfReportedReferral SET email = CASE WHEN email IS NOT NULL THEN 'ref-' || rowid || '@dev.invalid' END;
UPDATE Affiliate SET email = 'affiliate-' || rowid || '@dev.invalid', name = 'Affiliate ' || rowid, agreementNote = NULL, inviteToken = CASE WHEN inviteToken IS NOT NULL THEN lower(hex(randomblob(16))) END;
UPDATE AffiliateSelfReportedReferral SET name = 'Referral ' || rowid, note = NULL, adminNote = NULL;
UPDATE AffiliateTrainerReferral SET trainerName = 'Trainer ' || rowid, note = NULL;
UPDATE AffiliateManualPayout SET note = NULL;
UPDATE CoachBetaSignup SET name = CASE WHEN name IS NOT NULL THEN 'Beta ' || rowid END;

-- What trainers wrote about their clients (health conditions, notes, photos, uploaded file names).
UPDATE PtContraindication SET condition = 'Condition ' || rowid, notes = NULL;
UPDATE PtReport SET coachNote = '';
UPDATE PtImportedWorkout SET notes = NULL;
UPDATE PtBooking SET notes = NULL;
UPDATE PtProgressPhoto SET blobKey = 'dev-scrubbed/' || id, note = NULL;
UPDATE PtImport SET fileName = 'import-' || rowid || '.csv';

-- Payments: no live Stripe object ids (a dev call can't touch a real account).
-- Each row gets its own value (dev_scrubbed_<table>_<rowid>): several of these columns are unique.
UPDATE Affiliate SET stripeAccountId = CASE WHEN stripeAccountId IS NOT NULL THEN 'dev_scrubbed_aff_' || rowid END;
UPDATE AffiliateCommission SET stripeSubscriptionId = CASE WHEN stripeSubscriptionId IS NOT NULL THEN 'dev_scrubbed_sub_' || rowid END, stripeInvoiceId = CASE WHEN stripeInvoiceId IS NOT NULL THEN 'dev_scrubbed_inv_' || rowid END, stripeCustomerId = CASE WHEN stripeCustomerId IS NOT NULL THEN 'dev_scrubbed_cus_' || rowid END;
UPDATE AffiliatePayout SET stripeTransferId = CASE WHEN stripeTransferId IS NOT NULL THEN 'dev_scrubbed_tr_' || rowid END;
UPDATE PtStripeAccount SET stripeAccountId = 'dev_scrubbed_acct_' || rowid;
UPDATE PtOffer SET stripeProductId = CASE WHEN stripeProductId IS NOT NULL THEN 'dev_scrubbed_prod_' || rowid END, stripePriceId = CASE WHEN stripePriceId IS NOT NULL THEN 'dev_scrubbed_price_' || rowid END;
UPDATE PtClientPlan SET stripeCustomerId = CASE WHEN stripeCustomerId IS NOT NULL THEN 'dev_scrubbed_cus_' || rowid END, stripeSubscriptionId = CASE WHEN stripeSubscriptionId IS NOT NULL THEN 'dev_scrubbed_sub_' || rowid END, stripeCheckoutId = CASE WHEN stripeCheckoutId IS NOT NULL THEN 'dev_scrubbed_cs_' || rowid END;
-- Stripe's hosted invoice link works without auth: null it with the id.
UPDATE PtPayment SET stripeId = CASE WHEN stripeId IS NOT NULL THEN 'dev_scrubbed_pay_' || rowid END, hostedUrl = NULL;
-- Chat photos (including private kinds: injury, bloodwork, body) keep no prod storage key.
UPDATE ChatPhoto SET blobKey = 'dev-scrubbed/' || id;

-- Wearable OAuth tokens are encrypted with prod's key; dev can't use them anyway.
UPDATE WearableConnection SET tokensEnc = '';
-- Trainers' words about their clients: notes, report narratives, notifications, and the uploaded roster as uploaded.
UPDATE PtNote SET body = '[scrubbed]';
UPDATE PtReport SET narrative = '[scrubbed]';
UPDATE PtNotification SET title = '[scrubbed]', body = '[scrubbed]';
UPDATE PtImport SET fileName = 'scrubbed.xlsx', sheetsJson = '[]';
-- Quarantined form videos: ContentFlag keeps their gs:// object path; dev must not.
UPDATE ContentFlag SET excerpt = '' WHERE excerpt LIKE 'gs://%';
