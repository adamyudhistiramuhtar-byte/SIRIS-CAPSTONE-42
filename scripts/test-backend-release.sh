#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

case "${1:-opt-in}" in
  gate|regular|opt-in|restore|runtime|frontend|cleanup|v2) suite="${1:-opt-in}" ;;
  *) printf '%s\n' 'Usage: bash scripts/test-backend-release.sh [gate|regular|opt-in|restore|runtime|frontend|cleanup|v2]' >&2; exit 2 ;;
esac

export DOTENV_CONFIG_PATH=/dev/null
export NODE_ENV=test ALLOWED_ORIGIN=http://localhost:5173 API_PREFIX=/api/v1

reserve_loopback_port() {
  node --input-type=module -e '
    import net from "node:net";
    const server = net.createServer();
    server.once("error", ({code}) => {
      console.error(`Gate 09: socket 127.0.0.1 tidak tersedia (${code}).`);
      process.exitCode = 1;
    });
    server.listen(0, "127.0.0.1", () => {
      console.log(server.address().port);
      server.close();
    });
  '
}

if [[ "$suite" == gate ]]; then
  gate_result=0
  npm exec -- eslint apps/api packages/contracts tests/integration || gate_result=1
  (npm run build:contracts && npm run typecheck --workspace=@siris/api && npm run build:api) || gate_result=1

  if ! reserve_loopback_port >/dev/null; then
    exit 1
  fi

  DATABASE_URL='' DATABASE_MIGRATION_URL='' SIRIS_RESTORE_DATABASE_URL='' PRIVATE_STORAGE_ROOT='' \
    SIRIS_RUN_PG_IMPORT_TESTS=false SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS=false SIRIS_RUN_UJI_V2_TESTS=false \
    SIRIS_UJI_WORKFLOW_DELIVERY_ENABLED=false SIRIS_UJI_AUTH_ENABLED=true \
    npm exec -- vitest run --project api apps/api || gate_result=1

  for required_suite in regular opt-in restore runtime cleanup v2; do
    printf '\nGate 09 suite %s\n' "$required_suite"
    bash scripts/test-backend-release.sh "$required_suite" || gate_result=1
  done
  exit "$gate_result"
fi

release_root="$(mktemp -d /tmp/siris-release.XXXXXXXX)"
cleanup_release() {
  pg_ctl -D "$release_root/pg" -m fast -w stop >/dev/null 2>&1 || true
  if ! pg_ctl -D "$release_root/pg" status >/dev/null 2>&1; then
    rm -rf -- "$release_root"
  fi
}
trap cleanup_release EXIT
pg_port="$(reserve_loopback_port)"
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
initdb -D "$release_root/pg" -U postgres --auth=trust --no-locale -E UTF8 >"$release_root/init.log" 2>&1
pg_ctl -D "$release_root/pg" -l "$release_root/postgres.log" -o "-h 127.0.0.1 -p $pg_port -k $release_root" -w start
psql_release() {
  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$pg_port" -U postgres "$@"
}
psql_release -d postgres -qc 'CREATE DATABASE siris_ci'
psql_release -d siris_ci -qc 'CREATE EXTENSION "uuid-ossp"; CREATE ROLE siris_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;'

export DATABASE_MIGRATION_URL="postgresql://postgres@127.0.0.1:$pg_port/siris_ci"
export DATABASE_URL="postgresql://siris_app@127.0.0.1:$pg_port/siris_ci"
export PRIVATE_STORAGE_ROOT="$release_root/evidence"
export SIRIS_UJI_AUTH_ENABLED=true SIRIS_UJI_SEED_ENABLED=true
export SIRIS_UJI_IMPORT_MAX_BYTES=10000000 SIRIS_UJI_PREVIEW_TTL_SECONDS=3600
export SIRIS_RUN_PG_IMPORT_TESTS=true SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS=false
export SIRIS_RUN_UJI_V2_TESTS=false SIRIS_UJI_WORKFLOW_DELIVERY_ENABLED=false
export SIRIS_RESTORE_DATABASE_URL=''
for role in PURCHASING WAREHOUSE PRODUCTION MANAGEMENT; do
  export "SIRIS_UJI_${role}_USERNAME=uji_release_${role}"
  export "SIRIS_UJI_${role}_PASSWORD=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')"
done
npm run db:migrate
npm run db:migrate
fixture_db_secret="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))')"
SIRIS_CONFIRM_DB_ROLE_PROVISION=yes SIRIS_RUNTIME_ROLE=siris_app SIRIS_MIGRATOR_ROLE=siris_migrator \
  SIRIS_RUNTIME_DB_PASSWORD="$fixture_db_secret" SIRIS_MIGRATOR_DB_PASSWORD="$fixture_db_secret" \
  npm run db:provision-roles -- --apply
psql_release -d siris_ci -q -f database/seeds/001_initial_seed.sql -f database/seeds/002_reference_masters_uji.sql
npm run db:seed:uji-users

if [[ "$suite" == v2 ]]; then
  npm run db:migrate -- --uji-v2
  npm run db:migrate -- --uji-v2
  psql_release -d postgres -qc 'CREATE DATABASE siris_test_restore_v2'
  export SIRIS_RESTORE_DATABASE_URL="postgresql://postgres@127.0.0.1:$pg_port/siris_test_restore_v2"
  export SIRIS_RUN_UJI_V2_TESTS=true SIRIS_UJI_WORKFLOW_DELIVERY_ENABLED=true
fi

case "$suite" in
  regular) npm run test:integration ;;
  v2)
    npm exec vitest -- run tests/integration/phase-v2.postgres.test.ts
    npm run build:contracts
    npm run build:api
    node tests/runtime/staging-readiness.mjs "$pg_port"
    ;;
  cleanup)
    cleanup_runs="${SIRIS_CLEANUP_RUNS:-1}"
    [[ "$cleanup_runs" =~ ^[1-9][0-9]?$ ]]
    for ((attempt=1; attempt<=cleanup_runs; attempt++)); do
      npm exec vitest -- run tests/integration/evidence-cleanup.postgres.test.ts
    done
    ;;
  opt-in) SIRIS_RUN_DESTRUCTIVE_MIGRATION_TESTS=true npm run test:integration ;;
  restore)
    psql_release -d postgres -qc 'CREATE DATABASE siris_test_restore_release'
    export SIRIS_RESTORE_DATABASE_URL="postgresql://postgres@127.0.0.1:$pg_port/siris_test_restore_release"
    npm exec vitest -- run tests/integration/domain-commit.postgres.test.ts -t 'E2E login'
    ;;
  frontend)
    npm run build:contracts
    npm run build:api
    node apps/web/tests/backend-v1.smoke.mjs
    ;;
  runtime)
    npm run build:api
    node --test tests/runtime/server-lifecycle.test.mjs
    ;;
esac
for preflight in import_integrity inbound_lifecycle inventory_reconciliation evidence_audit; do
  psql_release -d siris_ci -f "database/preflight/$preflight.sql"
done
