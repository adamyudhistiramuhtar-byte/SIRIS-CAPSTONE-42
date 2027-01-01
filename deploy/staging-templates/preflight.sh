#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

for tool in node npm psql; do
  command -v "$tool" >/dev/null || { echo "MISSING_COMMAND $tool"; exit 1; }
done

node -e 'if (process.versions.node.split(".")[0] !== "22") process.exit(1)' ||
  { echo 'UNSUPPORTED_NODE_VERSION'; exit 1; }

export DOTENV_CONFIG_PATH=/dev/null
node --input-type=module -e '
  import { env } from "./apps/api/dist/config/env.js";
  if (env.SIRIS_DEPLOYMENT_ENV !== "staging" || !env.SIRIS_UJI_AUTH_ENABLED
    || !env.SIRIS_UJI_WORKFLOW_DELIVERY_ENABLED || !env.SIRIS_UJI_IMPORT_MAX_BYTES
    || !env.SIRIS_UJI_PREVIEW_TTL_SECONDS || !env.PRIVATE_STORAGE_ROOT.startsWith("/")) {
    throw new Error("Profil, autentikasi, atau penyimpanan privat staging belum siap.");
  }
'

if [[ "${1:-}" == --plan ]]; then
  node scripts/migrate.mjs --staging-uji --plan
  exit 0
fi
node scripts/migrate.mjs --staging-uji --check
echo 'PREFLIGHT_RESULT=PASS'
