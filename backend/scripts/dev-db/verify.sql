-- Each row returned is a scrub failure. refresh.sh refuses to finish if any.
SELECT 'User.email real' FROM User WHERE email IS NOT NULL AND email NOT LIKE '%@dev.invalid' AND email <> 'dev@axiom.local' LIMIT 1;
SELECT 'User.expoPushToken' FROM User WHERE expoPushToken IS NOT NULL LIMIT 1;
SELECT 'User.hashedPassword' FROM User WHERE hashedPassword IS NOT NULL AND email <> 'dev@axiom.local' LIMIT 1;
SELECT 'User.store ids' FROM User WHERE stripeCustomerId IS NOT NULL OR appleId IS NOT NULL OR googleId IS NOT NULL OR appleOriginalTransactionId IS NOT NULL OR googlePurchaseToken IS NOT NULL LIMIT 1;
SELECT 'EmailVerificationCode' FROM EmailVerificationCode LIMIT 1;
SELECT 'PasswordResetCode' FROM PasswordResetCode LIMIT 1;
SELECT 'live stripe id' FROM PtStripeAccount WHERE stripeAccountId LIKE 'acct_%' LIMIT 1;
SELECT 'live stripe id' FROM Affiliate WHERE stripeAccountId LIKE 'acct_%' LIMIT 1;
SELECT 'InstitutionInvite.shortCode real' FROM InstitutionInvite WHERE shortCode IS NOT NULL AND shortCode NOT LIKE 'DEV%' LIMIT 1;
SELECT 'UserInvite.code real' FROM UserInvite WHERE code NOT LIKE 'dev-%' LIMIT 1;
SELECT 'PtProspect personal data' FROM PtProspect WHERE name NOT LIKE 'Prospect %' OR injuries IS NOT NULL OR notes IS NOT NULL OR phone IS NOT NULL LIMIT 1;
SELECT 'PtLead personal data' FROM PtLead WHERE name NOT LIKE 'Lead %' OR notes IS NOT NULL OR phone IS NOT NULL LIMIT 1;
SELECT 'PtContraindication notes' FROM PtContraindication WHERE notes IS NOT NULL OR condition NOT LIKE 'Condition %' LIMIT 1;
SELECT 'live stripe id' FROM AffiliateCommission WHERE stripeInvoiceId NOT LIKE 'dev_scrubbed%' OR stripeSubscriptionId NOT LIKE 'dev_scrubbed%' OR stripeCustomerId NOT LIKE 'dev_scrubbed%' LIMIT 1;
SELECT 'live stripe id' FROM AffiliatePayout WHERE stripeTransferId NOT LIKE 'dev_scrubbed%' LIMIT 1;
SELECT 'live stripe id' FROM PtClientPlan WHERE stripeSubscriptionId NOT LIKE 'dev_scrubbed%' OR stripeCustomerId NOT LIKE 'dev_scrubbed%' OR stripeCheckoutId NOT LIKE 'dev_scrubbed%' LIMIT 1;
SELECT 'live stripe id' FROM PtPayment WHERE stripeId NOT LIKE 'dev_scrubbed%' LIMIT 1;
