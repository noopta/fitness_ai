-- Each row returned is a scrub failure. refresh.sh refuses to finish if any.
SELECT 'User.email real' FROM User WHERE email IS NOT NULL AND email NOT LIKE '%@dev.invalid' AND email <> 'dev@axiom.local' LIMIT 1;
SELECT 'User.expoPushToken' FROM User WHERE expoPushToken IS NOT NULL LIMIT 1;
SELECT 'User.hashedPassword' FROM User WHERE hashedPassword IS NOT NULL AND email <> 'dev@axiom.local' LIMIT 1;
SELECT 'User.store ids' FROM User WHERE stripeCustomerId IS NOT NULL OR appleId IS NOT NULL OR googleId IS NOT NULL OR appleOriginalTransactionId IS NOT NULL OR googlePurchaseToken IS NOT NULL LIMIT 1;
SELECT 'EmailVerificationCode' FROM EmailVerificationCode LIMIT 1;
SELECT 'PasswordResetCode' FROM PasswordResetCode LIMIT 1;
SELECT 'live stripe id' FROM PtStripeAccount WHERE stripeAccountId LIKE 'acct_%' LIMIT 1;
SELECT 'live stripe id' FROM Affiliate WHERE stripeAccountId LIKE 'acct_%' LIMIT 1;
