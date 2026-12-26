---
title: "Doing onboarding again never switches a data source back on"
component: "backend/src/services/onboardingV2.ts"
boundary: "onboarding intake to the user's saved privacy choices"
tags: [consent, onboarding, coach-profile]
applies_when: "a flow rewrites User.coachProfile, or shows consent switches with preset values"
verified_revision: "57cf6735231a"
revalidate_when: "a new onboarding version, a new key on coachProfile that is not an intake answer, or a new consent source"
status: active
---

# Invariant

A source the user switched off under You › Privacy stays off until they switch it on. Both onboarding routes keep it, and the "what I can use" step starts from it.

# Why it was easy to miss

Onboarding rebuilds the whole profile blob from its answers, and consent lives in the same blob. A missing value reads as "on", so losing it turned access back on with no error. Carrying it over on the server was not enough: the app always sends all the switches, and they arrived preset to on.

# Verified prevention

- `gapsForGoal` in [onboardingV2.ts](backend/src/services/onboardingV2.ts) sends the saved values; `carryOver` in [homeBase.ts](backend/src/services/homeBase.ts) and the v3 route keep them.
- Tests: [onboardingBuildConsent](backend/src/__tests__/onboardingBuildConsent.test.ts) and [onboardingV3](backend/src/__tests__/onboardingV3.test.ts). Both fail on the old code and pass now. An explicit choice in the request still wins.

# Applicability and limits

The old web intake (`CoachOnboarding.tsx`) stores a whole new blob through `PUT /auth/profile` and still drops these keys. Not covered here.

# Revalidation and future use

For any new writer of the whole blob, ask which keys are not intake answers. Retire this if consent moves to its own column.
