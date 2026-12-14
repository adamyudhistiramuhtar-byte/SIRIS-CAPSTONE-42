-- Authoritative commit order untuk UC-14 latest committed run (forward-only).
--
-- Konteks: migration 013 hanya menyediakan reconciliation_runs.created_at. created_at
-- bukan bukti urutan commit (dua transaksi dapat memiliki created_at yang sama atau
-- berbalik urutan). Migration ini menambahkan allocator urutan yang diserialisasi
-- dengan row lock di dalam transaksi yang sama dengan INSERT reconciliation_runs.
--
-- Aturan:
-- - Tidak mengubah migration historis 001-016.
-- - Tidak menghapus data.
-- - Run historis yang belum memiliki commit_order dibiarkan NULL; adapter menandai
--   kelompok tersebut AMBIGUOUS_ORDER, tidak mengarang urutan dari created_at/id.
-- - Hanya untuk mode UJI.

ALTER TABLE reconciliation_runs
    ADD COLUMN IF NOT EXISTS commit_order BIGINT;

CREATE TABLE IF NOT EXISTS reconciliation_commit_sequence (
    id SMALLINT PRIMARY KEY,
    last_order BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT ck_reconciliation_commit_sequence_singleton CHECK (id = 1)
);

INSERT INTO reconciliation_commit_sequence (id, last_order)
VALUES (1, 0)
ON CONFLICT (id) DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reconciliation_runs_commit_order
    ON reconciliation_runs (commit_order)
    WHERE commit_order IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reconciliation_runs_commit_order
    ON reconciliation_runs (commit_order DESC)
    WHERE commit_order IS NOT NULL;
