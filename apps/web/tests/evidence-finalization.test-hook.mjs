// This preload runs only in the disposable browser acceptance API process.
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { PrivateEvidenceStorage } from '../../api/dist/modules/evidence/private-evidence-storage.js';

const database = new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV, 'test');
assert.equal(database.hostname, '127.0.0.1');
assert.equal(database.pathname, '/siris_ci');
const gate = resolve(process.env.SIRIS_BROWSER_FINALIZE_GATE);
assert.equal(dirname(gate), resolve(process.env.PRIVATE_STORAGE_ROOT));

const finalize = PrivateEvidenceStorage.prototype.finalize;
let firstKey;
PrivateEvidenceStorage.prototype.finalize = async function (staged, finalKey) {
  if (!firstKey) {
    firstKey = finalKey;
    throw new Error('Synthetic transient storage interruption');
  }
  if (finalKey === firstKey) {
    const deadline = Date.now() + 20_000;
    for (;;) {
      try {
        await access(gate);
        break;
      } catch (cause) {
        if (cause.code !== 'ENOENT' || Date.now() >= deadline) throw cause;
        await wait(50);
      }
    }
  }
  return finalize.call(this, staged, finalKey);
};
