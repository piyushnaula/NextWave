# 0004. Email + password with email-OTP verification (instead of Google Sign-In)
- Status: Proposed
- Date: 2026-10-22

## Context
- Spec §10/§14 proposes Google OIDC restricted to `gehu.ac.in`, but marks it conditional ("If university emails are on Google Workspace… If not, we use email OTP").
- All UI screens (Main, Signup, Settings, FacultySettings, AdminSettings policies) are designed around email + password, OTP for sign-up / reset / change, lockouts and session lifetime.
- Whether GEHU mail is Google Workspace is unverified; Google OIDC also needs a Google Cloud project + consent screen per environment.

## Decision
- Password auth with argon2id (`@node-rs/argon2`, prebuilt binaries — no node-gyp on Windows).
- Email ownership proven by a 6-digit OTP (HMAC-hashed at rest, TTL 10 min, 5 wrong → 15 min lockout, 60 s resend cooldown) for sign-up, password reset and password change.
- Domain + email pattern enforced server-side; role/section always from the roster (FR-3/4).
- Short-lived access JWT (15 min) + rotating opaque refresh token in HttpOnly cookie with family reuse detection; "keep me signed in" = 30-day refresh, else browser-session cookie.
- Auth provider sits behind an interface so Google OIDC can be added later as a second login method without touching roster logic.

## Alternatives considered
| Option | Pros | Cons |
|---|---|---|
| Google OIDC only | No passwords stored; MFA from Google | Depends on unverified Workspace setup; contradicts every auth screen |
| Magic link only | No passwords | Contradicts UI; email latency on every sign-in |

## Consequences
- We store password hashes → argon2id, lockouts, rate limits, reset revokes all sessions.
- Needs SMTP: Mailpit container locally (OTP visible at http://localhost:8025), real SMTP in production.
