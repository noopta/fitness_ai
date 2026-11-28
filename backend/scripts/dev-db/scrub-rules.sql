-- Scrub rules for the dev copy of the production database.
-- Applied by scripts/dev-db/refresh.sh to a fresh .backup copy, never to prod.
-- Keeps training, nutrition and chat data (what dev work needs) and removes
-- what identifies, contacts, charges or authenticates a real person.
-- `?` lines are optional: refresh.sh skips a rule whose table/column is absent.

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
UPDATE InstitutionInvite SET email = CASE WHEN email IS NOT NULL THEN 'invite-' || rowid || '@dev.invalid' END, token = lower(hex(randomblob(16)));
UPDATE PtProspect SET email = CASE WHEN email IS NOT NULL THEN 'prospect-' || rowid || '@dev.invalid' END, phone = NULL;
UPDATE PtLead SET email = CASE WHEN email IS NOT NULL THEN 'lead-' || rowid || '@dev.invalid' END, phone = NULL;
UPDATE PtClientProfile SET contactEmail = NULL, contactPhone = NULL;
UPDATE PtClientLink SET tokenHash = lower(hex(randomblob(16))), tokenCipher = NULL;
UPDATE CoachBetaSignup SET email = 'beta-' || rowid || '@dev.invalid', socialHandle = NULL, ip = NULL;
UPDATE AffiliateSelfReportedReferral SET email = CASE WHEN email IS NOT NULL THEN 'ref-' || rowid || '@dev.invalid' END;
UPDATE Affiliate SET email = 'affiliate-' || rowid || '@dev.invalid', inviteToken = CASE WHEN inviteToken IS NOT NULL THEN lower(hex(randomblob(16))) END;

-- Payments: no live Stripe object ids (a dev call can't touch a real account).
UPDATE Affiliate SET stripeAccountId = CASE WHEN stripeAccountId IS NOT NULL THEN 'dev_scrubbed_' || lower(hex(randomblob(6))) END;
UPDATE AffiliateCommission SET stripeSubscriptionId = CASE WHEN stripeSubscriptionId IS NOT NULL THEN 'dev_scrubbed' END, stripeInvoiceId = CASE WHEN stripeInvoiceId IS NOT NULL THEN 'dev_scrubbed' END, stripeCustomerId = CASE WHEN stripeCustomerId IS NOT NULL THEN 'dev_scrubbed' END;
UPDATE AffiliatePayout SET stripeTransferId = CASE WHEN stripeTransferId IS NOT NULL THEN 'dev_scrubbed' END;
UPDATE PtStripeAccount SET stripeAccountId = 'dev_scrubbed_' || lower(hex(randomblob(6)));
UPDATE PtOffer SET stripeProductId = CASE WHEN stripeProductId IS NOT NULL THEN 'dev_scrubbed' END, stripePriceId = CASE WHEN stripePriceId IS NOT NULL THEN 'dev_scrubbed' END;
UPDATE PtClientPlan SET stripeCustomerId = CASE WHEN stripeCustomerId IS NOT NULL THEN 'dev_scrubbed' END, stripeSubscriptionId = CASE WHEN stripeSubscriptionId IS NOT NULL THEN 'dev_scrubbed' END, stripeCheckoutId = CASE WHEN stripeCheckoutId IS NOT NULL THEN 'dev_scrubbed' END;
UPDATE PtPayment SET stripeId = CASE WHEN stripeId IS NOT NULL THEN 'dev_scrubbed' END;

-- Wearable OAuth tokens are encrypted with prod's key; dev can't use them anyway.
UPDATE WearableConnection SET tokensEnc = '';
