-- PROPOSED / TIDAK DITERAPKAN — forward-only reconciliation untuk API-01.
-- Dulu bernama proposed/011 lalu proposed/013/014; diganti ke 016 setelah root 014/015.
-- 012 tetap reservasi PR #71 untuk import commit idempotency.
-- File ini sengaja berada di folder proposed/: scripts/migrate.mjs hanya
-- membaca berkas top-level ^\d{3}_.+\.sql, sehingga tidak dijalankan otomatis.
-- Tidak mengubah 001-010/011, tidak menghapus data, tidak mereset database.
--
-- Tujuan: menyelaraskan konsekuensi 010 (scope actor+action+key) dengan
-- asumsi proposed/012 PR #71 (partial index) tanpa mengembalikan UNIQUE global
-- dari 001 yang sudah dihapus 010 dan bertentangan dengan kontrak API-01.

DO $reconcile$
BEGIN
    IF to_regclass('idempotency_records') IS NULL THEN
        RAISE EXCEPTION '016: tabel idempotency_records tidak ditemukan.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'idempotency_records'::regclass
          AND conname = 'uq_idempotency_actor_action_key'
          AND contype = 'u'
    ) THEN
        RAISE EXCEPTION '016: constraint uq_idempotency_actor_action_key (dari 010) belum ada.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'idempotency_records'::regclass
          AND contype = 'u'
          AND conname = 'idempotency_records_idempotency_key_key'
    ) THEN
        RAISE EXCEPTION '016: UNIQUE global 001 masih ada; kontrak API-01 mensyaratkan scope actor+action.';
    END IF;
END
$reconcile$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_idempotency_actor_action_key_partial
    ON idempotency_records (actor_id, action_type, idempotency_key)
    WHERE actor_id IS NOT NULL;

-- Catatan untuk PM/schema owner #22: proposed/012 tidak boleh diterapkan apa adanya.
-- Perlu ditulis ulang: hilangkan keharusan UNIQUE global, selaraskan status
-- COMPLETED/IN_PROGRESS dengan SUCCEEDED, dan tambahkan request_hash/batch_id
-- melalui migrasi forward-only terpisah setelah keputusan.

-- Temuan review Phase 7 (Rendah): actor_id nullable membuat UNIQUE actor-scoped
-- tidak menegakkan apa pun untuk baris baru dengan actor NULL. 010 sudah
-- diterapkan dan tidak boleh diubah; proposal ini menambah penjaga forward-only
-- untuk baris BARU. NOT VALID menjaga baris historis yang mungkin sudah NULL;
-- VALIDATE hanya boleh dijalankan setelah inventaris data dan persetujuan
-- schema owner.
DO $actor_guard$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'idempotency_records'::regclass
          AND conname = 'ck_idempotency_actor_required'
    ) THEN
        ALTER TABLE idempotency_records
            ADD CONSTRAINT ck_idempotency_actor_required
            CHECK (actor_id IS NOT NULL) NOT VALID;
    END IF;
END
$actor_guard$;
