# Class diagram backend UJI

Class diagram merujuk pada API dan skema dengan fingerprint `a010ede6bdc3cef2a6bdf195501d6932ef5124b361a9df888d1cd49aa120c682`. Diagram menampilkan kelas dan interface TypeScript serta hubungan pemakaian DTO. Kunci, kolom, kardinalitas dan constraint penyimpanan mengikuti ERD dan inventaris DDL. [ERD](ERD_UJI.md) · [Inventaris DDL](DATABASE_SCHEMA_FREEZE.json)

## Sesi dan identitas

```mermaid
classDiagram
    class AuthService {
        -AuthRepository repository
        -number ttlHours
        +login(username, password)
        +authenticate(token)
        +logout(tokenHash)
    }
    class AuthRepository {
        <<interface>>
        +findActiveUser(username)
        +createSession(input)
        +findSession(tokenHash)
        +touchSession(sessionId)
        +revokeSession(tokenHash)
    }
    class PostgresAuthRepository {
        -Pool pool
    }
    class AuthSessionRecord {
        <<interface>>
    }
    class AuthSessionResponse {
        <<interface>>
        +actor
        +mode
        +expires_at
    }
    class PermissionsDto {
        <<interface>>
        +warehouse_id
        +mode
        +permissions
    }
    AuthService --> AuthRepository
    PostgresAuthRepository ..|> AuthRepository
    AuthRepository ..> AuthSessionRecord
    AuthService ..> AuthSessionRecord
```

Route auth memproyeksikan sesi menjadi `AuthSessionResponse`. Route izin memproyeksikan permission beserta warehouse dan mode menjadi `PermissionsDto`. Provisioning dan grant memakai fungsi transaksi di `auth/account-access.ts`. Akses administratif menggunakan role Management dan grant gudang.

## Impor, koreksi dan penyimpanan bukti

```mermaid
classDiagram
    class SourceAdapter {
        <<interface>>
        +ImportKind kind
        +string version
        +parse(bytes, component)
    }
    class FixtureSourceAdapter {
        +ImportKind kind
        +parse(bytes, component)
    }
    class TabularSourceAdapter {
        +ImportKind kind
        +string version
        +parse(bytes, component, fileName, contractVersion, metadata)
    }
    class PostgresImportStagingRepository {
        -Pool pool
        +createBatch(input)
        +withClient(work)
    }
    class PostgresImportPreviewService {
        -number previewTtlSeconds
        +validate(client, actor, batchId, correlationId)
        +persistRevision(client, actor, batch, correlationId, lockDependencies, expectedReleaseCorrectionRef)
        +getPreview(client, actor, batchId)
    }
    class CorrectionsService {
        -Pool pool
        -PostgresImportPreviewService previews
        +list(context, filters)
        +detail(context, id, view)
        +committedSource(context, batchId, rowId)
        +create(context, input)
    }
    class CommittedCorrectionSourceDto {
        <<interface>>
        +source_row_id
        +source_preview_revision_id
        +expected_source_preview_fingerprint
        +validation_version
        +before_values
    }
    class PrivateEvidenceStorage {
        -string root
        +checkReady()
        +write(content, key)
        +read(expected)
        +finalize(staged, finalKey)
        +inspect(key)
    }
    class WorkflowEvidenceDto {
        <<interface>>
        +evidence_id
        +case_id
        +recommendation_id
        +status
    }
    class WorkflowEvidencePageDto {
        <<interface>>
        +items
        +next_cursor
    }
    FixtureSourceAdapter ..|> SourceAdapter
    CorrectionsService --> PostgresImportPreviewService
    CorrectionsService ..> CommittedCorrectionSourceDto
    WorkflowEvidencePageDto --> WorkflowEvidenceDto
```

Route impor menyusun parser, staging, preview dan commit. `TabularSourceAdapter` menggunakan kontrak parsing tabular yang menerima nama file, versi kontrak dan metadata. `CorrectionsService.committedSource` memakai revisi preview tersimpan untuk membentuk DTO koreksi. Route evidence memproyeksikan hasil job dengan `WorkflowEvidenceDto`, memakai `WorkflowEvidenceScope` serta fungsi otorisasi di `workflow-evidence.ts`. Route dan worker memakai `PrivateEvidenceStorage` yang sama.

## Pembacaan domain

```mermaid
classDiagram
    class ReceivingHistoryStore {
        +getHistory(inboundSourceRef)
        +getAllHistories()
        +isClosed(inboundSourceRef)
        +apply(rowNumber, row)
    }
    class ReceivingHistory {
        <<interface>>
        +inbound_source_ref
        +requested_date
        +uom
        +events
        +closed
    }
    class InventoryMetricsService {
        +query(actor, filter, correlationId)
    }
    class InboundOrderDto {
        <<interface>>
    }
    class CaseSummaryDto {
        <<interface>>
        +id
        +issue
        +state
        +version
        +due_at
    }
    class SupplierScorecardDto {
        <<interface>>
        +supplier_code
        +score
        +target
        +policy_version
    }
    class ManagementReportSnapshotDto {
        <<interface>>
        +id
        +report_kind
        +fingerprint
        +created_at
    }
    class ManagementDamageOversightDto {
        <<interface>>
        +report
        +case
        +dispositions
        +verifications
        +returns
        +evidence_associations
    }
    class DamageEvidenceAssociation {
        <<interface>>
        +evidence_id
        +target_type
        +target_id
        +case_version
    }
    class AccountResetTargetDto {
        <<interface>>
        +account_id
        +version
    }
    class KpiPolicyGovernanceDto {
        <<interface>>
        +version
        +maker_id
        +proposal_reason
        +proposed_at
        +checker_id
        +decision_reason
        +decided_at
    }
    ReceivingHistoryStore --> ReceivingHistory
    ManagementDamageOversightDto --> DamageEvidenceAssociation
```

Lineage inbound, supplier workflow, rekomendasi, KPI, laporan, rekonsiliasi, dashboard, dan inbox dirangkai lewat route factory serta fungsi transaksi. Hubungan objek penyimpanannya tercatat pada ERD, termasuk histori versi, subjek outbox, evidence, dan cakupan reviewer.

Lihat [inventaris sumber kelas dan DTO](ERD_CLASS_INVENTORY.md#pemetaan-kelas-layanan-dan-kontrak) dan [manifest route serta hash sumber](BACKEND_CONTRACT.json).
