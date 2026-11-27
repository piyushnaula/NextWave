#!/usr/bin/env sh
# Post-deploy smoke check against the public URL (no credentials needed).
#   infra/scripts/smoke.sh https://nextwave.gehu.ac.in
# Exits non-zero on the first failed check.
set -eu
BASE="${1:?usage: smoke.sh https://app-domain}"

check() {
  name="$1"; url="$2"; want="$3"
  got="$(curl -sk -o /dev/null -w '%{http_code}' "$url")"
  if [ "$got" = "$want" ]; then echo "ok   $name ($got)"; else echo "FAIL $name: expected $want, got $got"; exit 1; fi
}

check "web app"            "$BASE/"                            200
check "deep link (SPA)"    "$BASE/admin/system"                200
check "API liveness"       "$BASE/api/v1/health"               200
check "API readiness"      "$BASE/api/v1/health/ready"         200
check "auth required"      "$BASE/api/v1/me"                   401
check "metrics not public" "$BASE/metrics"                     404
check "webhook not public" "$BASE/api/v1/webhooks/livekit"     404

csp="$(curl -skI "$BASE/" | grep -i '^content-security-policy' || true)"
[ -n "$csp" ] && echo "ok   CSP header present" || { echo "FAIL CSP header missing"; exit 1; }
echo "All smoke checks passed."
