# ERD skema backend UJI

Fingerprint backend `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682`. Diagram mengikuti DDL final Phase 09R2. Katalog PostgreSQL dan restore v2 mengonfirmasi 66 PK dan 180 FK. [Inventaris skema](DATABASE_SCHEMA_FREEZE.json) · [Bukti gate](BACKEND_GATE_REPORT.md#keputusan-phase-09r2)

Setiap bagian menampilkan tabel dari satu domain dan parent yang dirujuk oleh FK. Tabel lintas domain muncul ulang. Label garis mengikuti urutan kolom FK. Garis utuh menandai FK yang termasuk dalam PK anak. Tanda UK menandai constraint unik satu kolom. Unique komposit, unique berdasarkan predikat, aksi FK, check, default, indeks, trigger, view dan atribut lainnya tercatat di [inventaris lengkap](ERD_CLASS_INVENTORY.md). Relasi opsional dibaca bersama check yang berlaku, termasuk pilihan target bukti.

## Identitas dan referensi

```mermaid
erDiagram
    users {
        uuid id PK
        varchar username UK
        varchar role
        boolean is_active
        timestamptz created_at
    }
    warehouses {
        uuid id PK
        varchar code UK
        boolean is_active
        timestamptz created_at
    }
    user_warehouses {
        uuid id PK
        uuid user_id FK
        uuid warehouse_id FK
        timestamptz created_at
    }
    auth_sessions {
        uuid id PK
        uuid user_id FK
        char token_hash UK
        timestamptz created_at
    }
    account_permission_grants {
        uuid user_id PK, FK
        uuid warehouse_id PK, FK
        varchar mode PK
        varchar permission PK
        uuid granted_by FK
    }
    materials {
        uuid id PK
        text mode
    }
    suppliers {
        uuid id PK
        text mode
    }
    cutoff_contexts {
        uuid id PK
        uuid warehouse_id FK
        date cutoff_date
        varchar mode
        varchar status
        uuid created_by FK
        timestamptz created_at
    }
    users ||..o{ user_warehouses : "user_id"
    warehouses ||..o{ user_warehouses : "warehouse_id"
    users ||..o{ auth_sessions : "user_id"
    users |o..o{ account_permission_grants : "granted_by"
    user_warehouses ||--o{ account_permission_grants : "user_id, warehouse_id"
    warehouses ||..o{ cutoff_contexts : "warehouse_id"
    users |o..o{ cutoff_contexts : "created_by"
```

## Impor dan idempotensi

```mermaid
erDiagram
    import_batches {
        uuid id PK
        uuid warehouse_id FK
        varchar kind
        varchar mode
        varchar status
        uuid created_by FK
        timestamptz created_at
        uuid cutoff_id FK
    }
    staging_rows {
        uuid id PK
        uuid batch_id FK
        timestamptz created_at
    }
    validation_issues {
        uuid id PK
        uuid batch_id FK
        uuid staging_row_id FK
        timestamptz created_at
    }
    import_preview_revisions {
        uuid id PK
        uuid batch_id FK
        uuid created_by FK
        timestamptz created_at
    }
    import_warning_acknowledgments {
        uuid preview_id PK, FK
        uuid actor_id FK
    }
    idempotency_records {
        uuid id PK
        uuid actor_id FK
        varchar status
        timestamptz created_at
        uuid warehouse_id FK
        varchar mode
    }
    cutoff_contexts {
        uuid id PK
    }
    users {
        uuid id PK
    }
    warehouses {
        uuid id PK
    }
    warehouses ||..o{ import_batches : "warehouse_id"
    users |o..o{ import_batches : "created_by"
    cutoff_contexts |o..o{ import_batches : "cutoff_id"
    import_batches ||..o{ staging_rows : "batch_id"
    import_batches ||..o{ validation_issues : "batch_id"
    staging_rows |o..o{ validation_issues : "staging_row_id"
    import_batches ||..o{ import_preview_revisions : "batch_id"
    users ||..o{ import_preview_revisions : "created_by"
    import_preview_revisions ||--o| import_warning_acknowledgments : "preview_id"
    users ||..o{ import_warning_acknowledgments : "actor_id"
    users |o..o{ idempotency_records : "actor_id"
    warehouses |o..o{ idempotency_records : "warehouse_id"
```

## Inbound dan WO

```mermaid
erDiagram
    inbound_references {
        uuid id PK
        uuid warehouse_id FK
        varchar mode
        uuid material_id FK
        uuid supplier_id FK
        varchar uom
        uuid source_row_id FK
        timestamptz created_at
    }
    commitment_events {
        uuid id PK
        uuid inbound_id FK
        uuid source_row_id FK
        timestamptz created_at
    }
    receiving_events {
        uuid id PK
        uuid inbound_id FK
        varchar uom
        uuid source_row_id FK
        timestamptz created_at
        uuid supersedes_receiving_id FK
    }
    receipt_inspections {
        uuid id PK
        uuid inbound_id FK
        uuid receipt_id FK, UK
        uuid warehouse_id FK
        varchar mode FK
        timestamptz created_at
    }
    work_order_materials {
        uuid id PK
        uuid warehouse_id FK
        uuid material_id FK
        varchar uom
        varchar data_status
        timestamptz created_at
    }
    work_order_material_provenance {
        uuid work_order_material_id PK, FK
        uuid warehouse_id FK
        varchar mode FK
        uuid source_batch_id FK
        uuid source_row_id FK, UK
        uuid inbound_id FK
    }
    inbound_release_revisions {
        uuid inbound_id PK, FK
        uuid correction_id FK, UK
        uuid warehouse_id FK
        varchar mode FK
        uuid source_row_id FK, UK
        timestamptz effective_at
    }
    inbound_assessment_revisions {
        uuid correction_id PK, FK
        uuid inbound_id FK
        uuid warehouse_id FK
        varchar mode FK
        timestamptz effective_at
        timestamptz created_at
    }
    correction_recompute_jobs {
        uuid correction_id PK, FK
    }
    correction_requests {
        uuid id PK, FK
        uuid warehouse_id FK
        varchar mode FK
    }
    import_batches {
        uuid id PK
        uuid warehouse_id FK
        varchar mode
    }
    materials {
        uuid id PK
    }
    staging_rows {
        uuid id PK
        uuid batch_id FK
    }
    suppliers {
        uuid id PK
    }
    warehouses {
        uuid id PK
    }
    warehouses ||..o{ inbound_references : "warehouse_id"
    materials ||..o{ inbound_references : "material_id"
    suppliers ||..o{ inbound_references : "supplier_id"
    staging_rows ||..o{ inbound_references : "source_row_id"
    inbound_references ||..o{ commitment_events : "inbound_id"
    staging_rows ||..o{ commitment_events : "source_row_id"
    inbound_references ||..o{ receiving_events : "inbound_id"
    staging_rows ||..o{ receiving_events : "source_row_id"
    receiving_events |o..o{ receiving_events : "inbound_id, supersedes_receiving_id"
    receiving_events ||..o| receipt_inspections : "inbound_id, receipt_id"
    inbound_references ||..o{ receipt_inspections : "inbound_id, warehouse_id, mode"
    warehouses ||..o{ work_order_materials : "warehouse_id"
    materials ||..o{ work_order_materials : "material_id"
    work_order_materials ||..o| work_order_material_provenance : "work_order_material_id, warehouse_id, mode"
    import_batches ||..o{ work_order_material_provenance : "source_batch_id, warehouse_id, mode"
    staging_rows ||..o| work_order_material_provenance : "source_row_id, source_batch_id"
    inbound_references |o..o{ work_order_material_provenance : "inbound_id, warehouse_id, mode"
    inbound_references ||--o| inbound_release_revisions : "inbound_id"
    staging_rows ||..o| inbound_release_revisions : "source_row_id"
    correction_requests ||..o| inbound_release_revisions : "correction_id, warehouse_id, mode"
    correction_recompute_jobs ||--o| inbound_assessment_revisions : "correction_id"
    correction_requests ||..o| inbound_assessment_revisions : "correction_id, warehouse_id, mode"
    inbound_references ||..o{ inbound_assessment_revisions : "inbound_id, warehouse_id, mode"
```

## Persediaan dan rekonsiliasi

```mermaid
erDiagram
    stock_snapshots {
        uuid id PK
        uuid batch_id FK, UK
        uuid cutoff_id FK
        timestamptz created_at
    }
    stock_lines {
        uuid id PK
        uuid snapshot_id FK
        uuid material_id FK
        varchar uom
        uuid source_row_id FK
        timestamptz created_at
    }
    stock_support_rows {
        uuid id PK
        uuid snapshot_id FK
        uuid source_row_id FK
        timestamptz created_at
    }
    count_sessions {
        uuid id PK
        uuid batch_id FK, UK
        uuid cutoff_id FK
        timestamptz created_at
    }
    count_lines {
        uuid id PK
        uuid session_id FK
        uuid material_id FK
        varchar uom
        uuid source_row_id FK
        timestamptz created_at
    }
    reconciliation_runs {
        uuid id PK
        uuid stock_snapshot_id FK
        uuid count_session_id FK
        uuid created_by FK
        timestamptz created_at
    }
    reconciliation_lines {
        uuid id PK
        uuid run_id FK
        uuid material_id FK
        uuid stock_line_id FK
        uuid count_line_id FK
        varchar status
        timestamptz created_at
    }
    reconciliation_commit_sequence {
        smallint id PK
    }
    reconciliation_assessment_revisions {
        uuid correction_id PK, FK
        uuid warehouse_id FK
        varchar mode FK
        uuid cutoff_id FK
        uuid stock_snapshot_id FK
        uuid count_session_id FK
        timestamptz created_at
    }
    correction_recompute_jobs {
        uuid correction_id PK, FK
    }
    correction_requests {
        uuid id PK, FK
        uuid warehouse_id FK
        varchar mode FK
    }
    cutoff_contexts {
        uuid id PK
    }
    import_batches {
        uuid id PK
    }
    materials {
        uuid id PK
    }
    staging_rows {
        uuid id PK
    }
    users {
        uuid id PK
    }
    import_batches ||..o| stock_snapshots : "batch_id"
    cutoff_contexts ||..o{ stock_snapshots : "cutoff_id"
    stock_snapshots ||..o{ stock_lines : "snapshot_id"
    materials ||..o{ stock_lines : "material_id"
    staging_rows ||..o{ stock_lines : "source_row_id"
    stock_snapshots ||..o{ stock_support_rows : "snapshot_id"
    staging_rows ||..o{ stock_support_rows : "source_row_id"
    import_batches ||..o| count_sessions : "batch_id"
    cutoff_contexts ||..o{ count_sessions : "cutoff_id"
    count_sessions ||..o{ count_lines : "session_id"
    materials ||..o{ count_lines : "material_id"
    staging_rows ||..o{ count_lines : "source_row_id"
    stock_snapshots ||..o{ reconciliation_runs : "stock_snapshot_id"
    count_sessions ||..o{ reconciliation_runs : "count_session_id"
    users ||..o{ reconciliation_runs : "created_by"
    reconciliation_runs ||..o{ reconciliation_lines : "run_id"
    materials ||..o{ reconciliation_lines : "material_id"
    stock_lines |o..o{ reconciliation_lines : "stock_line_id"
    count_lines |o..o{ reconciliation_lines : "count_line_id"
    correction_recompute_jobs ||--o| reconciliation_assessment_revisions : "correction_id"
    cutoff_contexts ||..o{ reconciliation_assessment_revisions : "cutoff_id"
    stock_snapshots ||..o{ reconciliation_assessment_revisions : "stock_snapshot_id"
    count_sessions ||..o{ reconciliation_assessment_revisions : "count_session_id"
    correction_requests ||..o| reconciliation_assessment_revisions : "correction_id, warehouse_id, mode"
```

## Bukti dan audit

Setiap bukti dan job memilih tepat satu target dari stock line, count line, receipt, kasus supplier, atau penugasan. Batch wajib untuk ketiga target impor. View `uji_evidence_target_scope` dan `uji_workflow_evidence_target_scope` menyajikan referensi gudang UJI sesuai jenis target.

```mermaid
erDiagram
    evidence {
        uuid id PK
        uuid stock_line_id FK
        uuid created_by FK
        timestamptz created_at
        uuid count_line_id FK
        uuid receipt_id FK
        uuid supplier_case_id FK
        uuid recommendation_id FK
    }
    evidence_upload_jobs {
        uuid id PK
        uuid actor_id FK
        uuid warehouse_id FK
        uuid batch_id FK
        uuid stock_line_id FK
        uuid staging_key UK
        text state
        timestamptz created_at
        uuid count_line_id FK
        uuid receipt_id FK
        uuid supplier_case_id FK
        uuid recommendation_id FK
    }
    evidence_cleanup_claims {
        uuid object_key PK
        uuid warehouse_id FK
        uuid batch_id FK
    }
    workflow_evidence_links {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
        uuid evidence_id FK
        uuid case_id FK
        uuid correction_id FK
        integer correction_revision FK
        uuid damage_report_id FK
        uuid verification_id FK
        uuid return_id FK
        uuid recommendation_id FK
        uuid linked_by FK
        timestamptz created_at
    }
    audit_events {
        uuid id PK
        uuid actor_id FK
        uuid warehouse_id FK
        text mode
        timestamptz created_at
    }
    audit_event_batches {
        uuid event_id PK, FK
        uuid batch_id PK
    }
    correction_requests {
        uuid id PK, FK
        uuid warehouse_id FK
        varchar mode FK
    }
    correction_revisions {
        uuid request_id PK, FK
        integer revision PK
    }
    count_lines {
        uuid id PK
    }
    damage_reports {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    damage_verifications {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    import_batches {
        uuid id PK
    }
    management_recommendations {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    receiving_events {
        uuid id PK
    }
    resolution_cases {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    stock_lines {
        uuid id PK
    }
    supplier_return_tracks {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    users {
        uuid id PK
    }
    warehouses {
        uuid id PK
    }
    stock_lines |o..o{ evidence : "stock_line_id"
    users ||..o{ evidence : "created_by"
    count_lines |o..o{ evidence : "count_line_id"
    receiving_events |o..o{ evidence : "receipt_id"
    resolution_cases |o..o{ evidence : "supplier_case_id"
    management_recommendations |o..o{ evidence : "recommendation_id"
    users ||..o{ evidence_upload_jobs : "actor_id"
    warehouses ||..o{ evidence_upload_jobs : "warehouse_id"
    import_batches |o..o{ evidence_upload_jobs : "batch_id"
    stock_lines |o..o{ evidence_upload_jobs : "stock_line_id"
    count_lines |o..o{ evidence_upload_jobs : "count_line_id"
    receiving_events |o..o{ evidence_upload_jobs : "receipt_id"
    resolution_cases |o..o{ evidence_upload_jobs : "supplier_case_id"
    management_recommendations |o..o{ evidence_upload_jobs : "recommendation_id"
    warehouses |o..o{ evidence_cleanup_claims : "warehouse_id"
    import_batches |o..o{ evidence_cleanup_claims : "batch_id"
    warehouses ||..o{ workflow_evidence_links : "warehouse_id"
    evidence ||..o{ workflow_evidence_links : "evidence_id"
    users ||..o{ workflow_evidence_links : "linked_by"
    resolution_cases |o..o{ workflow_evidence_links : "case_id, warehouse_id, mode"
    correction_requests |o..o{ workflow_evidence_links : "correction_id, warehouse_id, mode"
    correction_revisions |o..o{ workflow_evidence_links : "correction_id, correction_revision"
    damage_reports |o..o{ workflow_evidence_links : "damage_report_id, warehouse_id, mode"
    damage_verifications |o..o{ workflow_evidence_links : "verification_id, warehouse_id, mode"
    supplier_return_tracks |o..o{ workflow_evidence_links : "return_id, warehouse_id, mode"
    management_recommendations |o..o{ workflow_evidence_links : "recommendation_id, warehouse_id, mode"
    users |o..o{ audit_events : "actor_id"
    warehouses |o..o{ audit_events : "warehouse_id"
    audit_events ||--o{ audit_event_batches : "event_id"
```

## Koreksi dan kasus

```mermaid
erDiagram
    correction_requests {
        uuid id PK, FK
        uuid warehouse_id FK
        varchar mode FK
        uuid source_batch_id FK
        uuid source_row_id FK
        uuid requested_by FK
        text state
        integer version
        integer reviewed_revision FK
        uuid reviewed_by FK
        uuid applied_by FK
        uuid replacement_batch_id FK
        timestamptz effective_at
        uuid cancelled_by FK
        timestamptz created_at
    }
    correction_replacement_batches {
        uuid batch_id PK, FK
        uuid request_id FK
        uuid warehouse_id FK
        varchar mode FK
    }
    correction_revisions {
        uuid request_id PK, FK
        integer revision PK
        integer previous_revision FK
        uuid replacement_batch_id FK
        uuid replacement_row_id FK
        char preview_fingerprint FK
        uuid created_by FK
        timestamptz created_at
    }
    correction_recompute_jobs {
        uuid correction_id PK, FK
        uuid warehouse_id FK
        varchar mode FK
        text status
    }
    resolution_cases {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
        uuid inbound_id FK
        uuid reconciliation_line_id FK
        uuid validation_issue_id FK
        uuid damage_report_id FK
        text state
        uuid owner_id FK
        uuid assignee_id FK
        uuid created_by FK
        integer version
        timestamptz created_at
    }
    case_actions {
        uuid case_id PK, FK
        integer case_version PK
        uuid actor_id FK
        timestamptz created_at
    }
    case_action_evidence {
        uuid case_id PK, FK
        integer case_version PK, FK
        uuid evidence_id PK, FK
    }
    supplier_case_contacts {
        uuid case_id PK, FK
        integer case_version PK, FK
    }
    damage_reports {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    evidence {
        uuid id PK
    }
    import_batches {
        uuid id PK
        uuid warehouse_id FK
        varchar mode
    }
    import_preview_revisions {
        uuid id PK
        uuid batch_id FK
        char fingerprint
    }
    inbound_references {
        uuid id PK
    }
    reconciliation_lines {
        uuid id PK
    }
    staging_rows {
        uuid id PK
        uuid batch_id FK
    }
    users {
        uuid id PK
    }
    validation_issues {
        uuid id PK
    }
    warehouses {
        uuid id PK
    }
    users ||..o{ correction_requests : "requested_by"
    users |o..o{ correction_requests : "reviewed_by"
    users |o..o{ correction_requests : "applied_by"
    users |o..o{ correction_requests : "cancelled_by"
    import_batches ||..o{ correction_requests : "source_batch_id, warehouse_id, mode"
    staging_rows |o..o{ correction_requests : "source_row_id, source_batch_id"
    import_batches |o..o{ correction_requests : "replacement_batch_id, warehouse_id, mode"
    correction_replacement_batches |o..o| correction_requests : "id, replacement_batch_id"
    correction_revisions |o..o| correction_requests : "id, reviewed_revision"
    correction_requests ||..o{ correction_replacement_batches : "request_id, warehouse_id, mode"
    import_batches ||..o| correction_replacement_batches : "batch_id, warehouse_id, mode"
    correction_requests ||--o{ correction_revisions : "request_id"
    users ||..o{ correction_revisions : "created_by"
    correction_replacement_batches ||..o{ correction_revisions : "request_id, replacement_batch_id"
    staging_rows |o..o{ correction_revisions : "replacement_row_id, replacement_batch_id"
    import_preview_revisions ||..o{ correction_revisions : "replacement_batch_id, preview_fingerprint"
    correction_revisions |o..o{ correction_revisions : "request_id, previous_revision"
    correction_requests ||..o| correction_recompute_jobs : "correction_id, warehouse_id, mode"
    warehouses ||..o{ resolution_cases : "warehouse_id"
    inbound_references |o..o{ resolution_cases : "inbound_id"
    reconciliation_lines |o..o{ resolution_cases : "reconciliation_line_id"
    validation_issues |o..o{ resolution_cases : "validation_issue_id"
    users ||..o{ resolution_cases : "owner_id"
    users |o..o{ resolution_cases : "assignee_id"
    users ||..o{ resolution_cases : "created_by"
    damage_reports |o..o{ resolution_cases : "damage_report_id, warehouse_id, mode"
    resolution_cases ||--o{ case_actions : "case_id"
    users ||..o{ case_actions : "actor_id"
    evidence ||--o{ case_action_evidence : "evidence_id"
    case_actions ||--o{ case_action_evidence : "case_id, case_version"
    case_actions ||--o| supplier_case_contacts : "case_id, case_version"
```

## Kerusakan dan retur

```mermaid
erDiagram
    damage_reports {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
        uuid inbound_id FK
        uuid receipt_id FK
        uuid reported_by FK
        varchar uom
        text state
        integer version
        timestamptz created_at
    }
    damage_report_revisions {
        uuid damage_report_id PK, FK
        integer revision PK
        uuid actor_id FK
    }
    disposition_versions {
        uuid damage_report_id PK, FK
        integer version PK
        integer previous_version FK
        uuid decided_by FK
        varchar uom
        timestamptz effective_at
        timestamptz created_at
    }
    damage_executions {
        uuid id PK
        uuid damage_report_id FK
        integer disposition_version FK
        uuid performed_by FK
        varchar uom
    }
    damage_verifications {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
        uuid damage_report_id FK
        integer disposition_version FK
        uuid return_id FK
        uuid verifier_id FK
        varchar uom
        uuid execution_id FK
    }
    supplier_return_tracks {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
        uuid damage_report_id FK
        integer disposition_version FK
        varchar uom
        text state
        integer version
        uuid created_by FK
        timestamptz created_at
    }
    supplier_return_actions {
        uuid return_id PK, FK
        integer return_version PK
        text state
        uuid actor_id FK
    }
    inbound_references {
        uuid id PK
        uuid warehouse_id FK
        varchar mode
    }
    receiving_events {
        uuid id PK
        uuid inbound_id FK
    }
    users {
        uuid id PK
    }
    users ||..o{ damage_reports : "reported_by"
    inbound_references ||..o{ damage_reports : "inbound_id, warehouse_id, mode"
    receiving_events ||..o| damage_reports : "inbound_id, receipt_id"
    damage_reports ||--o{ damage_report_revisions : "damage_report_id"
    users ||..o{ damage_report_revisions : "actor_id"
    damage_reports ||--o{ disposition_versions : "damage_report_id"
    users ||..o{ disposition_versions : "decided_by"
    disposition_versions |o..o{ disposition_versions : "damage_report_id, previous_version"
    users ||..o{ damage_executions : "performed_by"
    disposition_versions ||..o{ damage_executions : "damage_report_id, disposition_version"
    users ||..o{ damage_verifications : "verifier_id"
    damage_reports ||..o{ damage_verifications : "damage_report_id, warehouse_id, mode"
    disposition_versions ||..o{ damage_verifications : "damage_report_id, disposition_version"
    supplier_return_tracks |o..o{ damage_verifications : "return_id, damage_report_id, disposition_version"
    damage_executions |o..o{ damage_verifications : "execution_id, damage_report_id, disposition_version"
    users ||..o{ supplier_return_tracks : "created_by"
    damage_reports ||..o{ supplier_return_tracks : "damage_report_id, warehouse_id, mode"
    disposition_versions ||..o| supplier_return_tracks : "damage_report_id, disposition_version"
    supplier_return_tracks ||--o{ supplier_return_actions : "return_id"
    users ||..o{ supplier_return_actions : "actor_id"
```

## Rekomendasi dan KPI

```mermaid
erDiagram
    management_recommendations {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
        uuid source_case_id FK
        uuid assigned_to FK
        uuid assigned_by FK
        text state
        integer version
        timestamptz created_at
    }
    recommendation_actions {
        uuid recommendation_id PK, FK
        integer version PK
        uuid actor_id FK
        integer reviewed_version FK
    }
    recommendation_action_evidence {
        uuid recommendation_id PK, FK
        integer version PK, FK
        uuid evidence_id PK, FK
    }
    analytics_config_revisions {
        uuid warehouse_id PK, FK
        varchar mode PK
        varchar metric_code PK
        integer revision PK
        timestamptz effective_at
        uuid created_by FK
        timestamptz created_at
    }
    supplier_kpi_policies {
        uuid warehouse_id PK, FK
        varchar mode PK
        integer version PK
        uuid maker_id FK
        text proposal_reason "Nullable untuk data historis"
    }
    supplier_kpi_policy_components {
        uuid warehouse_id PK, FK
        varchar mode PK, FK
        integer policy_version PK, FK
        varchar metric_code PK, FK
        integer config_revision FK
    }
    supplier_kpi_policy_decisions {
        uuid warehouse_id PK, FK
        varchar mode PK, FK
        integer policy_version PK, FK
        uuid maker_id FK
        uuid checker_id FK
        text reason
        timestamptz decided_at
    }
    supplier_kpi_policy_categories {
        uuid warehouse_id PK, FK
        varchar mode PK, FK
        integer policy_version PK, FK
        text category_code PK
    }
    management_report_snapshots {
        uuid id PK
        uuid warehouse_id FK
        varchar mode
        uuid created_by FK
        timestamptz created_at
    }
    supplier_scorecard_findings {
        uuid id PK
        uuid report_id FK
        uuid warehouse_id FK
        varchar mode FK
        integer policy_version FK
    }
    evidence {
        uuid id PK
    }
    resolution_cases {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    users {
        uuid id PK
    }
    warehouses {
        uuid id PK
    }
    warehouses ||..o{ management_recommendations : "warehouse_id"
    users ||..o{ management_recommendations : "assigned_to"
    users ||..o{ management_recommendations : "assigned_by"
    resolution_cases |o..o{ management_recommendations : "source_case_id, warehouse_id, mode"
    management_recommendations ||--o{ recommendation_actions : "recommendation_id"
    users ||..o{ recommendation_actions : "actor_id"
    recommendation_actions |o..o{ recommendation_actions : "recommendation_id, reviewed_version"
    evidence ||--o{ recommendation_action_evidence : "evidence_id"
    recommendation_actions ||--o{ recommendation_action_evidence : "recommendation_id, version"
    warehouses ||--o{ analytics_config_revisions : "warehouse_id"
    users ||..o{ analytics_config_revisions : "created_by"
    warehouses ||--o{ supplier_kpi_policies : "warehouse_id"
    users ||..o{ supplier_kpi_policies : "maker_id"
    supplier_kpi_policies ||--o{ supplier_kpi_policy_components : "warehouse_id, mode, policy_version"
    analytics_config_revisions ||..o{ supplier_kpi_policy_components : "warehouse_id, mode, metric_code, config_revision"
    users ||..o{ supplier_kpi_policy_decisions : "checker_id"
    supplier_kpi_policies ||..o| supplier_kpi_policy_decisions : "warehouse_id, mode, policy_version, maker_id"
    supplier_kpi_policies ||--o{ supplier_kpi_policy_categories : "warehouse_id, mode, policy_version"
    warehouses ||..o{ management_report_snapshots : "warehouse_id"
    users ||..o{ management_report_snapshots : "created_by"
    management_report_snapshots ||..o{ supplier_scorecard_findings : "report_id, warehouse_id, mode"
    supplier_kpi_policies ||..o{ supplier_scorecard_findings : "warehouse_id, mode, policy_version"
```

## Event dan jurnal teknis

```mermaid
erDiagram
    workflow_outbox {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
        uuid audit_event_id FK, UK
        uuid batch_id FK
        uuid case_id FK
        uuid correction_id FK
        uuid account_id FK
        timestamptz created_at
        uuid recommendation_id FK
        uuid reconciliation_run_id FK
        uuid kpi_policy_id FK
    }
    notification_inbox {
        uuid event_id PK, FK
        uuid recipient_id PK, FK
        uuid warehouse_id FK
        varchar mode FK
        timestamptz created_at
    }
    workflow_delivery_attempts {
        uuid event_id PK, FK
        integer attempt PK
        text status
    }
    siris_schema_migrations {
        text filename PK
    }
    audit_events {
        uuid id PK
        uuid warehouse_id FK
        text mode
    }
    correction_requests {
        uuid id PK, FK
        uuid warehouse_id FK
        varchar mode FK
    }
    import_batches {
        uuid id PK
        uuid warehouse_id FK
        varchar mode
    }
    management_recommendations {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    reconciliation_runs {
        uuid id PK
    }
    resolution_cases {
        uuid id PK
        uuid warehouse_id FK
        varchar mode FK
    }
    supplier_kpi_policies {
        uuid warehouse_id PK, FK
        varchar mode PK
        integer version PK
        uuid id
    }
    users {
        uuid id PK
    }
    warehouses {
        uuid id PK
    }
    warehouses ||..o{ workflow_outbox : "warehouse_id"
    users |o..o{ workflow_outbox : "account_id"
    audit_events ||..o| workflow_outbox : "audit_event_id, warehouse_id, mode"
    import_batches |o..o{ workflow_outbox : "batch_id, warehouse_id, mode"
    resolution_cases |o..o{ workflow_outbox : "case_id, warehouse_id, mode"
    correction_requests |o..o{ workflow_outbox : "correction_id, warehouse_id, mode"
    management_recommendations |o..o{ workflow_outbox : "recommendation_id, warehouse_id, mode"
    reconciliation_runs |o..o{ workflow_outbox : "reconciliation_run_id"
    supplier_kpi_policies |o..o{ workflow_outbox : "kpi_policy_id, warehouse_id, mode"
    users ||--o{ notification_inbox : "recipient_id"
    workflow_outbox ||..o{ notification_inbox : "event_id, warehouse_id, mode"
    workflow_outbox ||--o{ workflow_delivery_attempts : "event_id"
```
