import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccountRole } from '@siris/contracts';
import { createApp } from '../../apps/api/src/app.js';
import { hashPassword } from '../../apps/api/src/auth/password.js';
import { env } from '../../apps/api/src/config/env.js';
import { processEvidenceJob } from '../../apps/api/src/modules/evidence/evidence-jobs.js';
import { PrivateEvidenceStorage } from '../../apps/api/src/modules/evidence/private-evidence-storage.js';
import { startInboundRecompute } from '../../apps/api/src/modules/inbound/inbound-recompute.js';
import { startWorkflowDelivery } from '../../apps/api/src/modules/notification/workflow-delivery.js';
import { startReconciliationRecompute } from '../../apps/api/src/modules/reconciliation/reconciliation-recompute.js';
import { jakartaBusinessDate } from '../../apps/api/src/shared/business-time.js';
import { closeDbPool, getDbPool } from '../../apps/api/src/shared/db/pool.js';
import { requireUjiV2MigrationTarget } from '../../scripts/migration-runner.mjs';
import { verifyBackupRestore } from './database/backup-restore-fixture.js';

vi.mock('../../apps/api/src/middleware/error-handler.js',async(importOriginal)=>{
  const original=await importOriginal<typeof import('../../apps/api/src/middleware/error-handler.js')>();
  const errorHandler:typeof original.errorHandler=(error,req,res,next)=>{
    const details=error as {code?:string;message?:string;table?:string;constraint?:string;position?:string};
    if (details.code && /^[0-9A-Z]{5}$/.test(details.code)) console.info('UJI database diagnostic',{
      code:details.code,table:details.table,constraint:details.constraint,position:details.position,
      permission:/^permission denied for (table|view|relation) [a-z_]+$/.test(details.message ?? '')?details.message:undefined,
    });
    return original.errorHandler(error,req,res,next);
  };
  return {...original,errorHandler};
});

const enabled=process.env.SIRIS_RUN_UJI_V2_TESTS==='true';
const app=createApp();
const today=jakartaBusinessDate(new Date());
const tag=randomUUID().slice(0,8);
type Actor={id:string;cookie:string;csrf:string};
let warehouseId:string;
let w:Actor,p:Actor,r:Actor,maker:Actor,checker:Actor,verifier:Actor;

function verifyResponse(res:request.Response,status:number) {
  expect(res.status, JSON.stringify(res.body.error ?? null)).toBe(status);
  return res.body.data;
}

function login(username:string,password:string) {
  return request(app).post('/api/v1/auth/login').set('Origin',env.ALLOWED_ORIGIN).send({username,password});
}

function signedActor(id:string,signed:request.Response):Actor {
  verifyResponse(signed,200);
  const cookie=(signed.headers['set-cookie'] as string[]).map((entry)=>entry.split(';')[0]).join('; ');
  return {id,cookie,csrf:decodeURIComponent(cookie.match(/(?:^|;\s*)siris_csrf=([^;]+)/)?.[1]??'')};
}

async function actor(role:AccountRole, suffix:string, password:string=randomUUID()) {
  const pool=getDbPool();
  const username=`v2_${tag}_${suffix}`;
  const {rows:[account]}=await pool.query<{id:string}>(`INSERT INTO users(username,password_hash,full_name,role)
    VALUES($1,$2,$3,$4) RETURNING id::text`,[username,await hashPassword(password),`V2 ${role}`,role]);
  await pool.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$2)',[account.id,warehouseId]);
  return signedActor(account.id,await login(username,password));
}

function headers(account:Actor,key=randomUUID()) {
  return { Cookie:account.cookie,Origin:env.ALLOWED_ORIGIN,'X-CSRF-Token':account.csrf,'Idempotency-Key':key };
}

function scoped(path:string, extra='', selectedWarehouse=warehouseId) {
  return `/api/v1/${path}?warehouse_id=${selectedWarehouse}&mode=UJI${extra}`;
}

function post(account:Actor,path:string,body:object,key?:ReturnType<typeof randomUUID>) {
  return request(app).post(scoped(path)).set(headers(account,key)).send(body);
}

async function stage(account:Actor,kind:string,file:string,reference:string,selectedWarehouse=warehouseId) {
  const uploaded=await request(app).post('/api/v1/imports').set(headers(account))
    .field('metadata',JSON.stringify({kind,warehouse_id:selectedWarehouse,mode:'UJI',contract_version:'proposed-0.1',
      source_name:'fixture.csv',source_reference:reference})).attach('file',Buffer.from(file),{filename:'fixture.csv',contentType:'text/csv'});
  return verifyResponse(uploaded,201).batch_id as string;
}

async function preview(account:Actor,batchId:string) {
  const response=await request(app).post(`/api/v1/imports/${batchId}/validation`).set(headers(account)).send({});
  const validated=verifyResponse(response,200);
  expect(validated.status).toBe('VALID');
  return validated as {fingerprint:string;warning_set_hash:string};
}

async function commit(account:Actor,batchId:string) {
  const validated=await preview(account,batchId);
  const response=await request(app).post(`/api/v1/imports/${batchId}/commit`).set(headers(account))
    .send({preview_fingerprint:validated.fingerprint,warning_set_hash:validated.warning_set_hash});
  verifyResponse(response,200);
  return validated;
}

const expectedHeader='source_ref,material_code,supplier_code,uom,requested_date,expected_quantity,release_date,order_date,po_ref';
async function sourceOrder(ref:string,quantity=100,orderDate=today,selectedWarehouse=warehouseId) {
  const batchId=await stage(p,'EXPECTED',`${expectedHeader}\n${ref},UJI-MAT-01,UJI-SUP-01,KG,${today},${quantity},,${orderDate},PO-${tag}\n`,ref,selectedWarehouse);
  const validated=await commit(p,batchId);
  const {rows:[source]}=await getDbPool().query<{inbound_id:string;source_row_id:string}>(
    'SELECT id::text AS inbound_id,source_row_id::text FROM inbound_references WHERE warehouse_id=$1 AND mode=\'UJI\' AND source_ref=$2',[selectedWarehouse,ref]);
  return {...source,batchId,fingerprint:validated.fingerprint};
}

async function closing(ref:string, quantity='80', selectedWarehouse=warehouseId) {
  const now=new Date().toISOString();
  const initial=await stage(p,'COMMITMENT',`inbound_source_ref,event_ref,event_type,promised_date,event_at\n${ref},PROMISE,INITIAL,${today},${now}\n`,`${ref}-C`,selectedWarehouse);
  await commit(p,initial);
  const event=await stage(w,'RECEIVING',`inbound_source_ref,event_ref,uom,received_quantity,received_at,is_closing,closing_reference\n${ref},FINAL,KG,${quantity},${new Date().toISOString()},TRUE,CLOSING-${tag}\n`,`${ref}-R`,selectedWarehouse);
  await commit(w,event);
  const {rows:[receipt]}=await getDbPool().query<{id:string}>(`SELECT e.id::text FROM receiving_events e
     JOIN inbound_references i ON i.id=e.inbound_id WHERE i.warehouse_id=$1 AND i.mode='UJI' AND i.source_ref=$2`,[selectedWarehouse,ref]);
  return receipt.id;
}

async function receiptEvidence(receiptId:string) {
  const doc=await PDFDocument.create();
  doc.addPage();
  const res=await request(app).post('/api/v1/evidence').set(headers(w)).field('receipt_id',receiptId)
    .attach('file',Buffer.from(await doc.save()),{filename:'receipt.pdf',contentType:'application/pdf'});
  const data=verifyResponse(res,201);
  expect(data).toMatchObject({receipt_id:receiptId,status:'READY'});
  return data.evidence_id as string;
}

async function workflowDocument() {
  const doc=await PDFDocument.create();
  doc.addPage();
  return Buffer.from(await doc.save());
}

function uploadWorkflowEvidence(account:Actor, path:string, bytes:Buffer, key=randomUUID()) {
  return request(app).post(path).set(headers(account,key)).attach('file',bytes,{filename:'workflow.pdf',contentType:'application/pdf'});
}

async function inventoryFixture(kind:'STOCK'|'COUNT',cutoffId:string,revisionName:string,rows:object[],supersedes?:string) {
  const metadata={kind,warehouse_id:warehouseId,mode:'UJI',contract_version:'proposed-0.1',source_name:'inventory.json',
    source_reference:`${tag}-${revisionName}`,cutoff_id:cutoffId,inventory_basis:{type:'UJI_ALIGNED_ON_HAND',
      scenario_ref:`S-${tag}`,population_ref:`P-${tag}`,effective_at:`${today}T01:00:00.000000Z`,revision:revisionName,
      ...(kind==='COUNT'?{stock_revision:'stock-v1',planned_material_codes:['UJI-MAT-01']}:{}),
      ...(supersedes?{supersedes_revision:supersedes}:{})}};
  const res=await request(app).post('/api/v1/imports').set(headers(w)).field('metadata',JSON.stringify(metadata))
    .attach('file',Buffer.from(JSON.stringify({kind,contract_version:'proposed-0.1',metadata,rows})),{filename:'inventory.json'});
  return {id:verifyResponse(res,201).batch_id as string,reference:metadata.source_reference};
}

describe.skipIf(!enabled)('Gate backend UJI v2.0 pada PostgreSQL',()=>{
  beforeAll(async()=>{
    const migrationUrl=process.env.DATABASE_MIGRATION_URL ?? '';
    const migrationDatabase=requireUjiV2MigrationTarget(migrationUrl,process.env.NODE_ENV);
    const runtimeDatabase=requireUjiV2MigrationTarget(env.DATABASE_URL,process.env.NODE_ENV);
    if (runtimeDatabase !== migrationDatabase || new URL(env.DATABASE_URL).host !== new URL(migrationUrl).host) {
      throw new Error('Gate v2.0 memerlukan koneksi runtime dan migrasi pada database disposable yang sama.');
    }
    const pool=getDbPool();
    const {rows:[server]}=await pool.query<{database:string}>('SELECT current_database() AS database');
    if (server.database !== runtimeDatabase) throw new Error('Database runtime tidak cocok dengan target tes v2.0.');
    const {rows:[warehouse]}=await pool.query<{id:string}>(`INSERT INTO warehouses(code,name,is_active) VALUES($1,$2,true)
      RETURNING id::text`,[`V2-${tag}`,`Gate ${tag}`]);
    warehouseId=warehouse.id;
    [w,p,r,maker,checker,verifier]=await Promise.all([
      actor('WAREHOUSE','warehouse'),actor('PURCHASING','buyer'),actor('PRODUCTION','production'),
      actor('MANAGEMENT','maker'),actor('MANAGEMENT','checker'),actor('WAREHOUSE','verifier'),
    ]);
    await pool.query(`INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission)
      VALUES($1,$4,'UJI','kpi.config.propose'),($2,$4,'UJI','kpi.config.approve'),($2,$4,'UJI','revision.approve'),
      ($1,$4,'UJI','recommendation.assign'),($2,$4,'UJI','recommendation.verify'),($3,$4,'UJI','damage.verify'),
      ($3,$4,'UJI','supplier.case.verify_physical')`,
    [maker.id,checker.id,verifier.id,warehouseId]);
  });
  afterAll(async()=>{await closeDbPool();});

  it('menerima ID gudang seed WH-01 untuk izin, metrik dan notifikasi dengan assignment yang sah',async()=>{
    const pool=getDbPool();
    const {rows:[warehouse]}=await pool.query<{id:string}>("SELECT id::text FROM warehouses WHERE code='WH-01'");
    const read=(account:Actor,path:string,id=warehouse.id,extra='')=>
      request(app).get(scoped(path,extra,id)).set('Cookie',account.cookie);
    await read(w,'auth/permissions').expect(403);
    await read(w,'auth/permissions','invalid-id').expect(400);

    await pool.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES ($1,$3),($2,$3)',[w.id,p.id,warehouse.id]);
    try {
      const permissions=verifyResponse(await read(w,'auth/permissions'),200);
      expect(permissions).toMatchObject({warehouse_id:warehouse.id,mode:'UJI',
        permissions:expect.arrayContaining([expect.objectContaining({permission:'dashboard.operational.read'})])});
      const inventory=verifyResponse(await read(w,'inventory/metrics',warehouse.id,
        '&cutoff_ids=00000000-0000-0000-0000-000000000010'),200);
      expect(inventory).toMatchObject({warehouse_id:warehouse.id,mode:'UJI'});
      expect(verifyResponse(await read(w,'inbound/notifications'),200)).toMatchObject({warehouse_id:warehouse.id,mode:'UJI'});
      await read(p,'inbound/metrics').expect(200);
      await read(r,'auth/permissions').expect(403);
      await read(w,'auth/permissions',warehouse.id,'&unsupported=true').expect(400);
    } finally {
      await pool.query('DELETE FROM user_warehouses WHERE warehouse_id=$1 AND user_id=ANY($2::uuid[])',[warehouse.id,[w.id,p.id]]);
    }
  });

  it('menjalankan provisioning Management dan pencabutan sesi dengan role database runtime terbatas',async()=>{
    const adminPassword=randomUUID();
    const originalAdmin=await actor('MANAGEMENT','admin',adminPassword);
    const getAccounts=(user:Actor)=>request(app).get(scoped('management/accounts')).set('Cookie',user.cookie);
    const getSession=(user:Actor)=>request(app).get('/api/v1/auth/session').set('Cookie',user.cookie);
    expect((await getAccounts(originalAdmin)).status).toBe(403);
    expect((await request(app).post('/api/v1/auth/register').send({})).status).toBe(404);

    const {rows:[privilege]}=await getDbPool().query<{can_update:boolean}>(`SELECT
      has_column_privilege('account_permission_grants','permission','UPDATE') AS can_update`);
    expect(privilege.can_update).toBe(false);
    const migrator=new Client({connectionString:process.env.DATABASE_MIGRATION_URL});
    await migrator.connect();
    try {
      await migrator.query('SELECT siris_bootstrap_management_uji($1,$2,$3)',[originalAdmin.id,warehouseId,randomUUID()]);
    } finally {
      await migrator.end();
    }
    expect((await getSession(originalAdmin)).status).toBe(401);
    const admin=signedActor(originalAdmin.id,await login(`v2_${tag}_admin`,adminPassword));
    verifyResponse(await getAccounts(admin),200);

    const username=`v2_${tag}_managed`;
    const initialPassword=randomUUID();
    const provisioning={username,display_name:'Operator UJI',role:'PRODUCTION',warehouse_ids:[warehouseId],
      credential_verifier:await hashPassword(initialPassword)};
    expect((await post(checker,'management/accounts',provisioning)).status).toBe(403);
    const key=randomUUID();
    const created=verifyResponse(await post(admin,'management/accounts',provisioning,key),201);
    const replay=verifyResponse(await post(admin,'management/accounts',provisioning,key),200);
    expect(replay).toMatchObject({account_id:created.account_id,replayed:true});
    expect(Object.hasOwn(created,'credential_verifier')).toBe(false);
    expect((await post(admin,`management/accounts/${admin.id}/permissions`,{
      expected_version:1,permission:'revision.approve',granted:true,
    })).status).toBe(403);

    const managed=signedActor(created.account_id,await login(username,initialPassword));
    const newPassword=randomUUID();
    const reset=verifyResponse(await post(admin,`management/accounts/${created.account_id}/reset`,{
      expected_version:created.version,credential_verifier:await hashPassword(newPassword),
    }),200);
    expect((await getSession(managed)).status).toBe(401);
    expect((await login(username,initialPassword)).status).toBe(401);
    const resetActor=signedActor(created.account_id,await login(username,newPassword));
    const disabled=await request(app).patch(scoped(`management/accounts/${created.account_id}/access`)).set(headers(admin))
      .send({expected_version:reset.version,role:'PRODUCTION',is_active:false});
    expect(verifyResponse(disabled,200).is_active).toBe(false);
    expect((await getSession(resetActor)).status).toBe(401);
    const audit=verifyResponse(await request(app).get(scoped('management/audit')).set('Cookie',admin.cookie),200);
    expect(audit.items.map((item:{action:string})=>item.action)).toEqual(expect.arrayContaining([
      'account.bootstrap','account.create','account.reset','account.access.update',
    ]));

    const delegate=await actor('MANAGEMENT','partial-admin');
    await getDbPool().query(`INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission)
      VALUES($1,$2,'UJI','permission.manage'),($1,$2,'UJI','account.manage')`,[delegate.id,warehouseId]);
    const adminGrantsPath=`management/accounts/${admin.id}/permissions`;
    const before=verifyResponse(await request(app).get(scoped(adminGrantsPath)).set('Cookie',delegate.cookie),200);
    expect(before.permissions).toContain('account.manage');
    const denied=await post(delegate,adminGrantsPath,{expected_version:before.version,permission:'account.manage',granted:false});
    expect(denied.status).toBe(409);
    expect(denied.body.error.code).toBe('LAST_AUTHORIZED_ADMIN');
    expect(verifyResponse(await request(app).get(scoped(adminGrantsPath)).set('Cookie',delegate.cookie),200)).toEqual(before);
    expect((await getSession(admin)).status).toBe(200);
  },30_000);

  it('membatasi pembacaan versi dan reset ke target yang diizinkan operator reset-only',async()=>{
    const pool=getDbPool();
    const operator=await actor('MANAGEMENT','reset-only');
    const target=await actor('PRODUCTION','reset-target');
    const sharedTarget=await actor('PRODUCTION','reset-shared');
    const {rows:[other]}=await pool.query<{id:string}>(`INSERT INTO warehouses(code,name) VALUES($1,'Gudang reset kedua')
      RETURNING id::text`,[`RESET-${tag}`]);
    await pool.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$2)',[sharedTarget.id,other.id]);
    await pool.query(`INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission) VALUES($1,$2,'UJI','account.reset')`,[operator.id,warehouseId]);
    const path=(id:string)=>`management/accounts/${id}/reset-target`;
    const read=(id:string,user=operator)=>request(app).get(scoped(path(id))).set('Cookie',user.cookie);
    await read(target.id,checker).expect(403);
    await read(target.id,p).expect(403);
    await read(operator.id).expect(403);
    await read(checker.id).expect(403);
    await read(verifier.id).expect(403);
    await read(sharedTarget.id).expect(403);
    await read(randomUUID()).expect(404);
    await request(app).get(scoped(path(target.id),'',other.id)).set('Cookie',operator.cookie).expect(403);
    await request(app).get(scoped(path(target.id)).replace('mode=UJI','mode=ACTUAL')).set('Cookie',operator.cookie).expect(400);
    await request(app).get(scoped('management/accounts')).set('Cookie',operator.cookie).expect(403);
    const metadata=verifyResponse(await read(target.id).expect('Cache-Control','private, no-store'),200);
    expect(metadata).toEqual({account_id:target.id,version:1});
    const grantPath=`management/accounts/${target.id}/permissions`;
    await request(app).get(scoped(grantPath)).set('Cookie',operator.cookie).expect(403);
    await post(operator,grantPath,{expected_version:metadata.version,permission:'damage.verify',granted:true}).expect(403);
    await request(app).patch(scoped(`management/accounts/${target.id}/access`)).set(headers(operator))
      .send({expected_version:metadata.version,role:'MANAGEMENT',is_active:true,warehouse_ids:[warehouseId,other.id]}).expect(403);
    const reset=(id:string,body:object,key?:ReturnType<typeof randomUUID>)=>post(operator,`management/accounts/${id}/reset`,body,key);
    const password=randomUUID();
    const body={expected_version:metadata.version,credential_verifier:await hashPassword(password)};
    await reset(sharedTarget.id,body).expect(403);
    await reset(checker.id,body).expect(403);
    const key=randomUUID();
    expect(verifyResponse(await reset(target.id,body,key),200)).toMatchObject({version:2,replayed:false});
    expect(verifyResponse(await reset(target.id,body,key),200)).toMatchObject({version:2,replayed:true});
    await reset(target.id,body).expect(409);
    expect(verifyResponse(await read(target.id),200)).toEqual({account_id:target.id,version:2});
    await request(app).get('/api/v1/auth/session').set('Cookie',target.cookie).expect(401);
    await login(`v2_${tag}_reset-target`,password).expect(200);
    const {rows:audit}=await pool.query(`SELECT action,outcome,context_safe FROM audit_events
      WHERE actor_id=$1 AND warehouse_id=$2 AND mode='UJI' AND action IN ('account.reset.target.read','account.reset')`,[operator.id,warehouseId]);
    expect(audit).toContainEqual({action:'account.reset.target.read',outcome:'SUCCESS',context_safe:{account_id:target.id,access_version:1}});
    expect(audit).toContainEqual(expect.objectContaining({action:'account.reset',outcome:'SUCCESS'}));
  },30_000);

  it('menampilkan dan memfilter tanggal PO dari sumber EXPECTED yang committed',async()=>{
    const orderDate=jakartaBusinessDate(new Date(Date.now()-86_400_000));
    const known=await sourceOrder(`V2-ORDER-DATE-${tag}`,100,orderDate);
    const missing=await sourceOrder(`V2-ORDER-MISSING-${tag}`,100,'');
    const history=async (filter:string)=>verifyResponse(
      await request(app).get(scoped('inbound/history',filter)).set('Cookie',p.cookie),200);
    expect((await history(`&inbound_id=${known.inbound_id}&order_from=${orderDate}&order_to=${orderDate}`)).items)
      .toEqual([expect.objectContaining({order_date:orderDate,order_date_reason:null,requested_date:today,po_ref:`PO-${tag}`})]);
    expect((await history(`&inbound_id=${missing.inbound_id}`)).items)
      .toEqual([expect.objectContaining({order_date:null,order_date_reason:'SOURCE_FIELD_UNAVAILABLE',requested_date:today})]);
    expect((await history(`&inbound_id=${missing.inbound_id}&order_from=${orderDate}`)).items).toEqual([]);
    const lineage=await history(`&source_batch_id=${known.batchId}&source_actor_id=${p.id}&po_ref=PO-${tag}`);
    expect(lineage.items).toEqual([expect.objectContaining({inbound_id:known.inbound_id,
      source_batch_id:known.batchId,source_actor_id:p.id,material_name:expect.any(String),material_name_basis:'CURRENT_MASTER'})]);
    expect((await history(`&source_batch_id=${known.batchId}&source_actor_id=${w.id}`)).items).toEqual([]);
    const first=await history(`&po_ref=PO-${tag}&source_actor_id=${p.id}&limit=1`);
    expect(first.next_cursor).toEqual(expect.any(String));
    const cursor=encodeURIComponent(first.next_cursor);
    const next=await history(`&po_ref=PO-${tag}&source_actor_id=${p.id}&limit=1&cursor=${cursor}`);
    expect(next.items[0].event_id).not.toBe(first.items[0].event_id);
    const mismatchedCursor=await request(app).get(scoped('inbound/history',`&po_ref=PO-${tag}&source_actor_id=${w.id}&cursor=${cursor}`))
      .set('Cookie',p.cookie);
    expect(mismatchedCursor.status).toBe(400);
    expect(mismatchedCursor.body.error.code).toBe('INVALID_CURSOR');
  },30_000);

  it('mengikat UC-17 ke scope reviewer, replay, snapshot recompute, dan inbox setelah commit',async()=>{
    const ref=`V2-REV-${tag}`;
    const source=await sourceOrder(ref);
    const sourcePath=scoped(`corrections/sources/${source.batchId}/rows/${source.source_row_id}`);
    const target=verifyResponse(await request(app).get(sourcePath).set('Cookie',p.cookie),200);
    expect(target).toMatchObject({kind:'EXPECTED',source_reference:ref,source_batch_id:source.batchId,source_row_id:source.source_row_id,
      expected_source_preview_fingerprint:source.fingerprint,before_values:{rows:[{values:{source_ref:ref}}]}});
    expect(target.before_values.rows[0].values.release_date ?? null).toBeNull();
    expect(target.source_preview_revision_id).toMatch(/^[\da-f-]{36}$/);
    expect(target.validation_version).toBeTruthy();
    expect(target.before_values.rows[0]).not.toHaveProperty('raw');
    await request(app).get(sourcePath).set('Cookie',checker.cookie).expect(403);
    await request(app).get(sourcePath.replace('mode=UJI','mode=ACTUAL')).set('Cookie',p.cookie).expect(400);
    await request(app).get(sourcePath.replace(warehouseId,randomUUID())).set('Cookie',p.cookie).expect(403);
    const other=await actor('PURCHASING','correction_other');
    await request(app).get(sourcePath).set('Cookie',other.cookie).expect(404);
    await request(app).get(scoped(`corrections/sources/${source.batchId}/rows/${randomUUID()}`)).set('Cookie',p.cookie).expect(404);
    const evidenceRef=`${ref}-EVIDENCE`;
    const candidate=await stage(p,'EXPECTED',`${expectedHeader}\n${ref},UJI-MAT-01,UJI-SUP-01,KG,${today},100,${today},${today},PO-${tag}\n`,evidenceRef);
    const body={workflow_kind:'COMMITTED',source_batch_id:source.batchId,source_row_id:source.source_row_id,replacement_batch_id:candidate,
      expected_source_preview_fingerprint:target.expected_source_preview_fingerprint,
      evidence_reference:evidenceRef,reason:'Release tercantum pada ekspor revisi UJI'};
    const stale=await post(p,'corrections',{...body,expected_source_preview_fingerprint:'0'.repeat(64)});
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('PREVIEW_STALE');
    const submitKey=randomUUID();
    const posted=await post(p,'corrections',body,submitKey);
    const correction=verifyResponse(posted,201);
    expect(verifyResponse(await post(p,'corrections',body,submitKey),200)).toMatchObject({id:correction.id,replayed:true});
    expect((await post(p,'corrections',body)).status).toBe(409);
    const wrong=await request(app).get(scoped(`corrections/${correction.id}`,'&view=review')).set('Cookie',maker.cookie);
    expect(wrong.status).toBe(403);
    const reviewed=await request(app).get(scoped(`corrections/${correction.id}`,'&view=review')).set('Cookie',checker.cookie);
    const detail=verifyResponse(reviewed,200);
    const input={decision:'APPROVED',expected_version:detail.version,reason:'Bukti UJI cocok',preview_fingerprint:detail.replacement_preview_fingerprint,
      warning_set_hash:detail.warning_set_hash};
    expect((await post(p,`corrections/${correction.id}/review`,input)).status).toBe(403);
    const key=randomUUID();
    const results=await Promise.all([post(checker,`corrections/${correction.id}/review`,input,key),post(checker,`corrections/${correction.id}/review`,input,key)]);
    const approvalResponseAt=performance.now();
    expect(results.map((result)=>verifyResponse(result,200).state)).toEqual(['APPLIED','APPLIED']);
    expect(results.filter((result)=>result.body.data.replayed)).toHaveLength(1);
    const pool=getDbPool();
    const stopRecompute=startInboundRecompute(pool);
    const stopDelivery=startWorkflowDelivery(pool);
    try {
      await expect.poll(async()=> (await request(app).get(scoped('notifications')).set('Cookie',p.cookie)).body.data?.items
        .find((item:{target_id:string;message_code:string})=>item.target_id===correction.id&&item.message_code==='CORRECTION_REVIEW')?.read_status,
        {timeout:7000}).toBe('UNREAD');
      console.info('UJI UC-17 approval_response_to_inbox_observation_ms',Math.round(performance.now()-approvalResponseAt));
      await expect.poll(async()=> (await pool.query('SELECT status FROM correction_recompute_jobs WHERE correction_id=$1',[correction.id])).rows[0]?.status,
        {timeout:7000}).toBe('READY');
      const revision=await request(app).get(scoped(`inbound/orders/${source.inbound_id}/revisions/${correction.id}`)).set('Cookie',p.cookie);
      expect(verifyResponse(revision,200).assessment.assessment.release_date).toBe(today);
      const original=await pool.query('SELECT release_date FROM inbound_references WHERE id=$1',[source.inbound_id]);
      expect(original.rows[0].release_date).toBeNull();
      const logs=verifyResponse(await request(app).get(scoped('audit/events',
        `&entity_type=CORRECTION&entity_id=${correction.id}`)).set('Cookie',p.cookie),200);
      expect(logs.events.map((event:{action:string})=>event.action)).toEqual(expect.arrayContaining(['correction.request','correction.review']));
      const inbox=verifyResponse(await request(app).get(scoped('notifications')).set('Cookie',p.cookie),200);
      const notice=inbox.items.find((item:{target_id:string;message_code:string})=>item.target_id===correction.id&&item.message_code==='CORRECTION_REVIEW');
      expect((await post(r,`notifications/${notice.notification_id}/read`,{})).status).toBe(404);
      const marked=verifyResponse(await post(p,`notifications/${notice.notification_id}/read`,{}),200);
      expect(verifyResponse(await post(p,`notifications/${notice.notification_id}/read`,{}),200).read_at).toBe(marked.read_at);
    }finally {await Promise.all([stopRecompute(),stopDelivery()]);}
  },30_000);

  it('membaca basis koreksi COMMITMENT aktif dan mempertahankan janji yang digantikan',async()=>{
    const ref=`09R-PROMISE-${tag}`;
    const origin=await sourceOrder(ref);
    const earlier=new Date(Date.now()-120_000).toISOString();
    const later=new Date(Date.now()-60_000).toISOString();
    const nextDate=new Date(Date.parse(today+'T00:00:00Z')+86_400_000).toISOString().slice(0,10);
    const header='inbound_source_ref,event_ref,event_type,promised_date,event_at';
    const source=await stage(p,'COMMITMENT',`${header}\n${ref},FIRST,INITIAL,${today},${earlier}\n`,ref+'-FIRST');
    await commit(p,source);
    const pool=getDbPool();
    const {rows:[original]}=await pool.query<{id:string;normalized_payload:object;raw_payload:object}>(
      'SELECT id::text,normalized_payload,raw_payload FROM staging_rows WHERE batch_id=$1',[source],
    );
    const path=scoped(`corrections/sources/${source}/rows/${original.id}`);
    const target=verifyResponse(await request(app).get(path).set('Cookie',p.cookie),200);
    expect(target).toMatchObject({kind:'COMMITMENT',before_values:{rows:[{values:{event_ref:'FIRST',promised_date:today}}]}});
    const evidenceRef=ref+'-CHANGE';
    const replacement=await stage(p,'COMMITMENT',`${header}\n${ref},NEW,CHANGE,${nextDate},${later}\n`,evidenceRef);
    const staged=await preview(p,replacement);
    const {id:correctionId}=verifyResponse(await post(p,'corrections',{workflow_kind:'COMMITTED',source_batch_id:source,
      source_row_id:original.id,replacement_batch_id:replacement,expected_source_preview_fingerprint:target.expected_source_preview_fingerprint,
      replacement_preview_fingerprint:staged.fingerprint,evidence_reference:evidenceRef,reason:'Janji pemasok dikoreksi dari sumber'}),201);
    const detail=verifyResponse(await request(app).get(scoped(`corrections/${correctionId}`,'&view=review')).set('Cookie',checker.cookie),200);
    expect(detail.after_values.rows[0].values.promised_date).toBe(nextDate);
    verifyResponse(await post(checker,`corrections/${correctionId}/review`,{
      decision:'APPROVED',expected_version:detail.version,preview_fingerprint:detail.replacement_preview_fingerprint,
      warning_set_hash:detail.warning_set_hash,reason:'Perubahan janji dibuktikan'},),200);
    expect((await pool.query('SELECT id::text,normalized_payload,raw_payload FROM staging_rows WHERE batch_id=$1',[source])).rows).toEqual([original]);
    expect((await pool.query('SELECT event_ref,promised_date::text FROM commitment_events WHERE inbound_id=$1 ORDER BY event_at',
      [origin.inbound_id])).rows).toEqual([{event_ref:'FIRST',promised_date:today},{event_ref:'NEW',promised_date:nextDate}]);
    await request(app).get(path).set('Cookie',p.cookie).expect(409);
  },30_000);

  it('memulihkan lease outbox dengan dua worker, mencegah duplikasi inbox, dan mencatat dead letter',async()=>{
    const pool=getDbPool();
    const staleRef=`V2-OUTBOX-LEASE-${tag}`;
    const staleBatch=await stage(p,'EXPECTED',`${expectedHeader}\n${staleRef},UJI-MAT-01,UJI-SUP-01,KG,${today},100,,${today},PO-${tag}\n`,staleRef);
    const validation=await preview(p,staleBatch);
    const commitPath=`/api/v1/imports/${staleBatch}/commit`;
    const rejected=await request(app).post(commitPath).set(headers(p))
      .send({preview_fingerprint:'0'.repeat(64),warning_set_hash:validation.warning_set_hash});
    expect(rejected.status).toBe(409);
    expect(rejected.body.error.code).toBe('PREVIEW_CHANGED');
    expect((await pool.query(`SELECT id FROM workflow_outbox WHERE batch_id=$1 AND warehouse_id=$2 AND mode='UJI'`,
      [staleBatch,warehouseId])).rows).toEqual([]);
    verifyResponse(await request(app).post(commitPath).set(headers(p))
      .send({preview_fingerprint:validation.fingerprint,warning_set_hash:validation.warning_set_hash}),200);

    const exhausted=await sourceOrder(`V2-OUTBOX-EXHAUSTED-${tag}`);
    const {rows:events}=await pool.query<{id:string;batch_id:string}>(`SELECT id::text,batch_id::text FROM workflow_outbox
      WHERE batch_id=ANY($1::uuid[]) AND warehouse_id=$2 AND mode='UJI'`,[[staleBatch,exhausted.batchId],warehouseId]);
    expect(events).toHaveLength(2);
    const recoveredId=events.find((event)=>event.batch_id===staleBatch)!.id;
    const exhaustedId=events.find((event)=>event.batch_id===exhausted.batchId)!.id;
    for(const [id,attempts] of [[recoveredId,1],[exhaustedId,6]] as const) {
      const fixture=await pool.query(`UPDATE workflow_outbox SET attempts=$2,lease_token=$3,
        lease_until=clock_timestamp()-interval '1 minute',available_at=clock_timestamp()-interval '1 day'
        WHERE id=$1 AND mode='UJI' AND warehouse_id=$4 AND completed_at IS NULL`,[id,attempts,randomUUID(),warehouseId]);
      expect(fixture.rowCount).toBe(1);
    }

    const stops=[startWorkflowDelivery(pool),startWorkflowDelivery(pool)];
    try {
      await expect.poll(async()=>{
        const {rows}=await pool.query<{id:string;completed:boolean;dead_lettered:boolean;has_lease:boolean}>(`SELECT id::text,
          completed_at IS NOT NULL AS completed,dead_lettered_at IS NOT NULL AS dead_lettered,lease_token IS NOT NULL AS has_lease
          FROM workflow_outbox WHERE id=ANY($1::uuid[])`,[[recoveredId,exhaustedId]]);
        return rows;
      },{timeout:7000}).toEqual(expect.arrayContaining([
        {id:recoveredId,completed:true,dead_lettered:false,has_lease:false},
        {id:exhaustedId,completed:false,dead_lettered:true,has_lease:false},
      ]));
      const {rows:attempts}=await pool.query(`SELECT event_id::text,attempt,status FROM workflow_delivery_attempts
        WHERE event_id=ANY($1::uuid[])`,[[recoveredId,exhaustedId]]);
      expect(attempts).toHaveLength(2);
      expect(attempts).toEqual(expect.arrayContaining([
        {event_id:recoveredId,attempt:2,status:'DELIVERED'},
        {event_id:exhaustedId,attempt:7,status:'DEAD_LETTER'},
      ]));
      const {rows:deliveries}=await pool.query<{recipient_id:string}>(`SELECT recipient_id::text FROM notification_inbox
        WHERE event_id=$1 ORDER BY recipient_id`,[recoveredId]);
      expect(deliveries.map((row)=>row.recipient_id)).toEqual([w.id,verifier.id].sort());
      expect((await pool.query(`SELECT recipient_id FROM notification_inbox WHERE event_id=$1`,[exhaustedId])).rows).toEqual([]);
      expect((await post(p,`notifications/${recoveredId}/read`,{})).status).toBe(404);
      verifyResponse(await post(w,`notifications/${recoveredId}/read`,{}),200);
      const otherInbox=verifyResponse(await request(app).get(scoped('notifications','&read=unread')).set('Cookie',verifier.cookie),200);
      expect(otherInbox.items).toContainEqual(expect.objectContaining({notification_id:recoveredId,read_status:'UNREAD'}));
    } finally {
      await Promise.all(stops.map((stop)=>stop()));
    }
  },30_000);

  it('membatasi inspeksi kerusakan, menolak self verification, dan menutup retur terhubung',async()=>{
    const ref=`V2-DAMAGE-${tag}`;
    const origin=await sourceOrder(ref,100,'');
    const receipt=await closing(ref);
    const evidence=await receiptEvidence(receipt);
    const now=()=>new Date().toISOString();
    const report={receipt_id:receipt,damaged_quantity:'5',uom:'KG',condition:'Kemasan rusak',occurred_at:now(),reason:'Inspeksi UJI',evidence_ids:[evidence]};
    expect((await post(p,'damage-reports',report)).status).toBe(403);
    expect((await post(w,'damage-reports',{...report,damaged_quantity:'81'})).status).toBe(409);
    const submitted=verifyResponse(await post(w,'damage-reports',report),201);
    const damagePath=`damage-reports/${submitted.damage_id}`;
    const overview=`management/${damagePath}`;
    const readOverview=(user:Actor)=>request(app).get(scoped(overview)).set('Cookie',user.cookie);
    await readOverview(checker).expect(403);
    await readOverview(p).expect(403);
    await readOverview(w).expect(403);
    const viewer=await actor('MANAGEMENT','oversight');
    const pool=getDbPool();
    const {rows:[other]}=await pool.query<{id:string}>(`INSERT INTO warehouses(code,name) VALUES($1,'Gudang oversight kedua')
      RETURNING id::text`,[`CASE-${tag}`]);
    await pool.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$2)',[viewer.id,other.id]);
    await pool.query(`INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission)
      VALUES($1,$2,'UJI','damage.oversight.read'),($1,$3,'UJI','damage.oversight.read')`,[viewer.id,warehouseId,other.id]);
    const initial=verifyResponse(await readOverview(viewer).expect('Cache-Control','private, no-store'),200);
    expect(initial).toMatchObject({mode:'UJI',report:{id:submitted.damage_id,receipt_id:receipt,warehouse_id:warehouseId,damaged_quantity:'5.000000'},
      source:{supplier_code:'UJI-SUP-01',material_code:'UJI-MAT-01',order_date:null,line_ref:null,po_ref:`PO-${tag}`,receipt_ref:'FINAL'},
      case:{id:submitted.case_id,owner_id:w.id},report_revisions:[expect.objectContaining({reason:report.reason})],
      dispositions:[],verifications:[],returns:[],evidence_associations:[{evidence_id:evidence,target_type:'DAMAGE_REPORT',target_id:submitted.damage_id,case_version:null}]});
    await request(app).get(scoped(overview,'',other.id)).set('Cookie',viewer.cookie).expect(404);
    await request(app).get(scoped(overview).replace('mode=UJI','mode=ACTUAL')).set('Cookie',viewer.cookie).expect(400);
    expect(verifyResponse(await request(app).get(scoped(damagePath)).set('Cookie',viewer.cookie),200)).not.toHaveProperty('receipt_id');
    const declared=verifyResponse(await request(app).get(scoped(damagePath)).set('Cookie',w.cookie),200);
    expect(declared.good_quantity).toBe('75.000000');
    const damageCasePath=`supplier-cases/${submitted.case_id}`;
    expect(verifyResponse(await request(app).get(scoped(damageCasePath)).set('Cookie',checker.cookie),200)).not.toHaveProperty('damage_report_id');
    expect(verifyResponse(await request(app).get(scoped(damageCasePath)).set('Cookie',viewer.cookie),200).damage_report_id).toBe(submitted.damage_id);
    const caseList=verifyResponse(await request(app).get(scoped('supplier-cases',`&issue=DAMAGE&source_ref=${ref}`))
      .set('Cookie',p.cookie),200);
    expect(caseList.items).toEqual([expect.objectContaining({id:submitted.case_id,issue:'DAMAGE'})]);
    const damageCase=verifyResponse(await request(app).get(scoped(damageCasePath)).set('Cookie',p.cookie),200);
    const assignedDamage=verifyResponse(await post(p,`${damageCasePath}/actions`,{action:'ASSIGN',
      assignee_id:p.id,expected_version:damageCase.version,reason:'PIC kerusakan UJI'}),200);
    const contactDamage={action:'CONTACT',expected_version:assignedDamage.version,channel:'EMAIL',
      summary:'Konfirmasi kondisi kiriman UJI',occurred_at:now(),reason:'Tindak lanjut kerusakan UJI',evidence_ids:[evidence]};
    expect((await post(w,`${damageCasePath}/actions`,contactDamage)).status).toBe(403);
    const loggedDamage=verifyResponse(await post(p,`${damageCasePath}/actions`,contactDamage),200);
    expect(loggedDamage.state).toBe(assignedDamage.state);
    const warehouseCase=verifyResponse(await request(app).get(scoped(damageCasePath)).set('Cookie',w.cookie),200);
    const warehouseContact=warehouseCase.actions.find((event:{action:string})=>event.action==='RECORD_SUPPLIER_FOLLOW_UP');
    expect(warehouseContact).toBeDefined();
    expect(warehouseContact.summary).toBeUndefined();
    expect(warehouseContact.evidence_ids).toBeUndefined();
    const proofQuery=`&case_id=${submitted.case_id}`;
    const uploadPath=scoped('workflow/evidence',proofQuery);
    const listed=verifyResponse(await request(app).get(uploadPath).set('Cookie',p.cookie),200);
    expect(listed.items).toContainEqual(expect.objectContaining({evidence_id:evidence,receipt_id:receipt,status:'READY'}));
    const purchaseProof=verifyResponse(await uploadWorkflowEvidence(p,uploadPath,await workflowDocument()),201);
    expect(purchaseProof).toMatchObject({case_id:submitted.case_id,receipt_id:null,status:'READY'});
    const purchaseEvidence=[purchaseProof.evidence_id];
    const proofContent=scoped(`workflow/evidence/${purchaseProof.evidence_id}/content`,proofQuery);
    const unlinked=await receiptEvidence(receipt);
    const unlinkedContent=scoped(`workflow/evidence/${unlinked}/content`,proofQuery);
    await request(app).get(proofContent).set('Cookie',viewer.cookie).expect(404);
    await request(app).get(unlinkedContent).set('Cookie',viewer.cookie).expect(404);
    await request(app).get(uploadPath).set('Cookie',checker.cookie).expect(403);
    await uploadWorkflowEvidence(viewer,uploadPath,await workflowDocument()).expect(403);
    await request(app).get(proofContent).set('Cookie',verifier.cookie).expect(404);
    await request(app).post(scoped(`${damagePath}/dispositions`)).set(headers(p)).send({expected_version:submitted.version,option:'RETURN',
      quantity:'5',uom:'KG',supplier_confirmation_ref:`SUP-${tag}`,reason:'Konfirmasi tanpa bukti'}).expect(400);
    const disposition={expected_version:submitted.version,option:'RETURN',quantity:'5',uom:'KG',supplier_confirmation_ref:`SUP-${tag}`,
      reason:'Konfirmasi retur UJI',evidence_ids:purchaseEvidence};
    await post(viewer,`${damagePath}/dispositions`,disposition).expect(403);
    const decision=verifyResponse(await post(p,`${damagePath}/dispositions`,disposition),201);
    await request(app).get(proofContent).set('Cookie',verifier.cookie).expect(200);
    await request(app).get(proofContent).set('Cookie',viewer.cookie).expect(200);
    await request(app).get(proofContent).set('Cookie',checker.cookie).expect(403);
    await request(app).get(scoped(`workflow/evidence/${purchaseProof.evidence_id}/content`,proofQuery,other.id)).set('Cookie',viewer.cookie).expect(404);
    await request(app).get(proofContent.replace('mode=UJI','mode=ACTUAL')).set('Cookie',viewer.cookie).expect(422);
    const visible=verifyResponse(await request(app).get(uploadPath).set('Cookie',viewer.cookie),200);
    expect(visible.items.map((row:{evidence_id:string})=>row.evidence_id).sort()).toEqual([evidence,purchaseProof.evidence_id].sort());
    expect(visible.items[0]).not.toHaveProperty('private_storage_key');
    const track=verifyResponse(await post(p,`${damagePath}/return`,{expected_version:decision.version,decision_version:decision.decision_version,
      quantity:'5',uom:'KG',erp_reference:`RET-${tag}`,reason:'Referensi ERP fixture',occurred_at:now(),evidence_ids:purchaseEvidence}),201);
    const trackPath=`${damagePath}/return/${track.return_id}/actions`;
    const tracked=verifyResponse(await readOverview(viewer),200);
    expect(tracked.returns[0]).toMatchObject({id:track.return_id,state:'APPROVED',sent_at:null,confirmed_at:null,closed_at:null});
    await post(viewer,trackPath,{expected_version:track.version,state:'SENT',reason:'Dilarang',occurred_at:now(),evidence_ids:purchaseEvidence}).expect(403);
    const sent=verifyResponse(await post(p,trackPath,{expected_version:track.version,state:'SENT',reason:'Pengiriman UJI',occurred_at:now(),evidence_ids:purchaseEvidence}),200);
    const confirmed=verifyResponse(await post(p,trackPath,{expected_version:sent.version,state:'CONFIRMED',reason:'Diterima di UJI',occurred_at:now(),evidence_ids:purchaseEvidence}),200);
    const execution=verifyResponse(await post(w,`${damagePath}/executions`,{expected_version:decision.version,decision_version:decision.decision_version,
      execution_reference:`EXEC-${tag}`,quantity:'5',uom:'KG',executed_at:now(),condition:'Rujukan paket retur',reason:'Pelaksanaan UJI',evidence_ids:[evidence]}),201);
    const verification={expected_version:execution.version,decision_version:decision.decision_version,execution_id:execution.execution_id,
      outcome:'VERIFIED',quantity:'5',uom:'KG',condition:'Bukti pelaksanaan cocok',reason:'Verifikasi UJI',evidence_ids:[evidence]};
    await getDbPool().query(`INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission) VALUES($1,$2,'UJI','damage.verify')`,[w.id,warehouseId]);
    expect((await post(p,`${damagePath}/verifications`,verification)).status).toBe(403);
    await post(viewer,`${damagePath}/verifications`,verification).expect(403);
    expect((await post(w,`${damagePath}/verifications`,verification)).status).toBe(403);
    const verified=verifyResponse(await post(verifier,`${damagePath}/verifications`,verification),201);
    expect(verified.return_id).toBe(track.return_id);
    const awaitingClosure=verifyResponse(await request(app).get(scoped(damagePath)).set('Cookie',p.cookie),200);
    expect(awaitingClosure.case_state).toBe('IN_RESOLUTION');
    expect(awaitingClosure.available_actions.return_close).toBe(true);
    const closed=verifyResponse(await post(p,trackPath,{expected_version:confirmed.version+2,state:'CLOSED',reason:'Verifikasi terhubung',
      occurred_at:now(),evidence_ids:purchaseEvidence}),200);
    expect(closed.state).toBe('CLOSED');
    const completed=verifyResponse(await request(app).get(scoped(damagePath)).set('Cookie',p.cookie),200);
    expect(completed.case_state).toBe('RESOLVED');
    const oversight=verifyResponse(await readOverview(viewer),200);
    expect(oversight).toMatchObject({case:{state:'RESOLVED',assignee_id:p.id},
      dispositions:[expect.objectContaining({option:'RETURN',decided_by:p.id,supplier_confirmation_ref:`SUP-${tag}`,reason:disposition.reason})],
      verifications:[expect.objectContaining({outcome:'VERIFIED',verifier_id:verifier.id,quantity:'5.000000',uom:'KG',reason:verification.reason,
        return_id:track.return_id,execution_id:execution.execution_id})],
      returns:[expect.objectContaining({id:track.return_id,state:'CLOSED',erp_reference:`RET-${tag}`,quantity:'5.000000',uom:'KG',
        sent_at:expect.any(String),confirmed_at:expect.any(String),closed_at:expect.any(String),actions:expect.arrayContaining([
          expect.objectContaining({state:'CONFIRMED',actor_id:p.id,reason:'Diterima di UJI'})])})],
      case_actions:expect.arrayContaining([expect.objectContaining({action:'RECORD_SUPPLIER_FOLLOW_UP',summary:contactDamage.summary})]),
      evidence_associations:expect.arrayContaining([expect.objectContaining({target_type:'CASE_ACTION',evidence_id:purchaseProof.evidence_id}),
        expect.objectContaining({target_type:'RETURN',target_id:track.return_id,evidence_id:purchaseProof.evidence_id}),
        expect.objectContaining({target_type:'VERIFICATION',evidence_id:evidence})])});
    expect(oversight.evidence_associations).not.toContainEqual(expect.objectContaining({evidence_id:unlinked}));
    const {rows:[returnProof]}=await pool.query('SELECT evidence_id::text,linked_by::text FROM workflow_evidence_links WHERE return_id=$1',[track.return_id]);
    expect(returnProof).toEqual({evidence_id:purchaseProof.evidence_id,linked_by:p.id});
    const {rows:[caseAudit]}=await pool.query(`SELECT count(*)::int AS total FROM workflow_outbox o JOIN audit_events a ON a.id=o.audit_event_id
      WHERE o.case_id=$1 AND (a.action='case.disposition.decide' OR a.action='case.return.track')`,[submitted.case_id]);
    expect(caseAudit.total).toBe(5);

    const issue={inbound_id:origin.inbound_id,issue:'QUANTITY_MISMATCH',reason:'Selisih FINAL UJI'};
    const incident=verifyResponse(await post(p,'supplier-cases',issue),201);
    expect(verifyResponse(await post(p,'supplier-cases',issue),201).id).toBe(incident.id);
    const path=`supplier-cases/${incident.id}/actions`;
    const assigned=verifyResponse(await post(p,path,{action:'ASSIGN',expected_version:incident.version,
      assignee_id:p.id,reason:'PIC Purchasing UJI'}),200);
    const contact=verifyResponse(await post(p,path,{action:'CONTACT',expected_version:assigned.version,
      channel:'PHONE',summary:'Konfirmasi jumlah yang diterima',occurred_at:now(),reason:'Riwayat kontak UJI',evidence_ids:[evidence]}),200);
    const investigation=verifyResponse(await post(p,path,{action:'START_RESOLUTION',expected_version:contact.version,reason:'Bukti lengkap'}),200);
    const submittedCase=verifyResponse(await post(p,path,{action:'SUBMIT_REVIEW',expected_version:investigation.version,
      review_lane:'PHYSICAL',reason:'Verifikasi jumlah fisik',evidence_ids:[evidence]}),200);
    const decisionBody={action:'RESOLVE',expected_version:submittedCase.version,reason:'Verifikasi fisik sah'};
    expect((await post(p,path,decisionBody)).status).toBe(403);
    expect(verifyResponse(await post(verifier,path,decisionBody),200).state).toBe('RESOLVED');
  },30_000);

  it('memproses policy KPI dua akun dan menjaga dashboard serta ekspor snapshot scoped',async()=>{
    const q={valid_from:today,valid_to:today,target:'0.900000',components:[{metric_code:'QUANTITY_MISMATCH_RATE',weight:'1'}],
      categories:[{code:'LOW',minimum:'0',maximum:'0.9'},{code:'HIGH',minimum:'0.9',maximum:'1'}]};
    const proposalReason='Evaluasi ketidaksesuaian jumlah sesuai hasil rapat UJI';
    await post(maker,'management/kpi-policies',q).expect(400);
    await post(maker,'management/kpi-policies',{...q,proposal_reason:'  '}).expect(400);
    await post(maker,'management/kpi-policies',{...q,proposal_reason:'x'.repeat(501)}).expect(400);
    const proposal={...q,proposal_reason:` ${proposalReason} `};
    await post(maker,'management/kpi-policies',{...proposal,components:[{metric_code:'QUANTITY_MISMATCH_RATE',weight:'0.99'}]}).expect(400);
    const proposalKey=randomUUID();
    const proposed=verifyResponse(await post(maker,'management/kpi-policies',proposal,proposalKey),201);
    expect(verifyResponse(await post(maker,'management/kpi-policies',proposal,proposalKey),200)).toMatchObject({id:proposed.id,replayed:true});
    await post(maker,'management/kpi-policies',{...proposal,proposal_reason:'Alasan berbeda'},proposalKey).expect(409);
    const policy=(id:string,user:Actor)=>request(app).get(scoped(`management/kpi-policies/${id}`)).set('Cookie',user.cookie);
    expect(verifyResponse(await policy(proposed.id,checker),200)).toMatchObject({maker_id:maker.id,proposal_reason:proposalReason,
      proposed_at:expect.any(String),decision:null,decision_reason:null,checker_id:null,decided_at:null});
    await policy(proposed.id,p).expect(403);
    await getDbPool().query(`INSERT INTO account_permission_grants(user_id,warehouse_id,mode,permission) VALUES($1,$2,'UJI','kpi.config.approve')`,[maker.id,warehouseId]);
    const approve={expected_version:proposed.version,decision:'APPROVED',reason:'Kebijakan ilustrasi UJI'};
    expect((await post(maker,`management/kpi-policies/${proposed.id}/decision`,approve)).status).toBe(403);
    await post(p,`management/kpi-policies/${proposed.id}/decision`,approve).expect(403);
    verifyResponse(await post(checker,`management/kpi-policies/${proposed.id}/decision`,approve),200);
    for(const account of [p,r,w,checker]) {
      const dashboard=verifyResponse(await request(app).get(scoped('dashboard')).set('Cookie',account.cookie),200);
      expect(dashboard.warehouse_id).toBe(warehouseId);
      if(account===r) {expect(dashboard.work_orders.risk.value).toBeNull();expect(dashboard.supplier).toBeUndefined();}
    }
    const reportFilters={kind:'SUPPLIER',from:today,to:today,as_of:today};
    const preview=verifyResponse(await request(app).get(scoped('management/reports/preview'))
      .query(reportFilters).set('Cookie',checker.cookie),200);
    const stale=await post(checker,'management/reports',{...reportFilters,preview_fingerprint:'0'.repeat(64)});
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('REPORT_PREVIEW_STALE');
    const snapshot=verifyResponse(await post(checker,'management/reports',{...reportFilters,preview_fingerprint:preview.fingerprint}),201);
    const saved=verifyResponse(await request(app).get(scoped(`management/reports/${snapshot.id}`)).set('Cookie',checker.cookie),200);
    expect(saved.data.policy.version).toBe(proposed.version);
    expect(saved.data.scorecards).toContainEqual(expect.objectContaining({supplier_code:'UJI-SUP-01',score:'0.000000',below_target:true}));
    const exported=await request(app).get(scoped(`management/reports/${snapshot.id}/export`,'&format=JSON')).set('Cookie',checker.cookie);
    expect(exported.status).toBe(200);
    expect(exported.body).toEqual(saved.data);
    expect(exported.body).toEqual(preview.report);
    expect((await request(app).get(scoped(`management/reports/${snapshot.id}/export`)).set('Cookie',p.cookie)).status).toBe(403);
    const csvPath=scoped(`management/reports/${snapshot.id}/export`,'&format=CSV');
    const exportedCsv=await request(app).get(csvPath).set('Cookie',checker.cookie).expect(200).expect('Content-Type',/text\/csv/);
    expect(exportedCsv.text).toContain(`"${warehouseId}","UJI","${today}","${today}","${today}","UJI-SUP-01","SCORECARD","FRACTION","0.000000"`);
    await request(app).get(csvPath).set('Cookie',p.cookie).expect(403);

    const finding=saved.findings.find((item:{supplier_code:string})=>item.supplier_code==='UJI-SUP-01');
    expect(finding).toBeDefined();
    const task=verifyResponse(await post(maker,'recommendations',{source_metric_ref:finding.id,assignee_id:p.id,
      instruction:'Tinjau selisih kuantitas pemasok UJI'}),201);
    const path=`recommendations/${task.id}/actions`;
    const working=verifyResponse(await post(p,path,{action:'START',expected_version:task.version,reason:'Mulai tindak lanjut'}),200);
    const proofQuery=`&recommendation_id=${task.id}`;
    const document=verifyResponse(await uploadWorkflowEvidence(p,scoped('workflow/evidence',proofQuery),await workflowDocument()),201);
    const checkProof=scoped(`workflow/evidence/${document.evidence_id}/content`,proofQuery);
    expect(document).toMatchObject({recommendation_id:task.id,receipt_id:null,status:'READY'});
    await request(app).get(checkProof).set('Cookie',checker.cookie).expect(404);
    await post(p,path,{action:'SUBMIT_RESOLUTION',expected_version:working.version,reason:'Tidak ada bukti'}).expect(400);
    const {rows:[receiptProof]}=await getDbPool().query<{id:string}>(`SELECT e.id::text FROM evidence e
      JOIN uji_evidence_target_scope s ON s.target_kind='RECEIPT' AND s.target_id=e.receipt_id
      WHERE s.warehouse_id=$1 AND e.storage_state='READY' LIMIT 1`,[warehouseId]);
    const submission=verifyResponse(await post(p,path,{action:'SUBMIT_RESOLUTION',expected_version:working.version,
      reason:'Tindak lanjut terverifikasi oleh bukti tugas dan sumber receipt',evidence_ids:[document.evidence_id,receiptProof.id]}),200);
    await request(app).get(checkProof).set('Cookie',checker.cookie).expect(200);
    await request(app).get(checkProof).set('Cookie',maker.cookie).expect(403);
    await post(p,path,{action:'VERIFY',expected_version:submission.version,reason:'Tidak dapat memverifikasi sendiri'}).expect(403);
    expect(verifyResponse(await post(checker,path,{action:'VERIFY',expected_version:submission.version,reason:'Bukti dan hasil cocok'}),200).state).toBe('RESOLVED');

    const competing=verifyResponse(await post(maker,'management/kpi-policies',proposal),201);
    const overlap=await post(checker,`management/kpi-policies/${competing.id}/decision`,{...approve,expected_version:competing.version});
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('KPI_EFFECTIVE_OVERLAP');
    const reject={expected_version:competing.version,decision:'REJECTED',reason:'Periode sudah memakai kebijakan sebelumnya'};
    verifyResponse(await post(checker,`management/kpi-policies/${competing.id}/decision`,reject),200);
    expect(verifyResponse(await policy(competing.id,checker),200)).toMatchObject({proposal_reason:proposalReason,
      decision:'REJECTED',decision_reason:reject.reason,checker_id:checker.id,decided_at:expect.any(String)});
    const nextDay=jakartaBusinessDate(new Date(Date.now()+86_400_000));
    const next=verifyResponse(await post(maker,'management/kpi-policies',{...proposal,valid_from:nextDay,valid_to:nextDay,target:'0.8'}),201);
    const nextPath=`management/kpi-policies/${next.id}/decision`;
    const nextDecision={...approve,expected_version:next.version};
    expect((await post(checker,nextPath,{...nextDecision,expected_version:proposed.version})).status).toBe(409);
    const approvalKey=randomUUID();
    const approvals=await Promise.all([post(checker,nextPath,nextDecision,approvalKey),post(checker,nextPath,nextDecision,approvalKey)]);
    const approved=approvals.map(result=>verifyResponse(result,200));
    expect(approved.map(item=>item.version)).toEqual([next.version,next.version]);
    expect(approved.filter(item=>item.replayed)).toHaveLength(1);
    expect(verifyResponse(await policy(proposed.id,checker),200)).toMatchObject({decision:'APPROVED',decision_reason:approve.reason,
      checker_id:checker.id,decided_at:expect.any(String),proposal_reason:proposalReason});
    const scorecards=async(day:string)=>verifyResponse(await request(app).get(scoped('analytics/scorecards'))
      .query({from:day,to:day,as_of:nextDay}).set('Cookie',p.cookie),200);
    expect((await scorecards(today)).policy).toMatchObject({version:proposed.version,target:'0.900000'});
    expect((await scorecards(nextDay)).policy).toMatchObject({version:next.version,target:'0.800000'});
    const historical=verifyResponse(await request(app).get(scoped(`management/reports/${snapshot.id}`)).set('Cookie',checker.cookie),200);
    expect(historical.data).toEqual(saved.data);
  },30_000);

  it('menjaga run stok lama, mengikat WO dan evidence COUNT, dan menilai ulang pasangan UC-17',async()=>{
    const pool=getDbPool();
    const {rows:[cutoff]}=await pool.query<{id:string}>(`INSERT INTO cutoff_contexts(warehouse_id,cutoff_date,cutoff_time,mode,status)
      VALUES($1,$2,'23:59','UJI','SIMULATED') RETURNING id::text`,[warehouseId,today]);
    const woSource=`V2-WO-${tag}`;
    const linkedInbound=await sourceOrder(woSource);
    const stock=await inventoryFixture('STOCK',cutoff.id,'stock-v1',[
      {row_number:1,component:'balance',normalized:{material_code:'UJI-MAT-01',uom:'KG',system_quantity:'10'}},
      {row_number:2,component:'wo',normalized:{material_code:'UJI-MAT-01',uom:'KG',work_order_ref:woSource,
        required_quantity:'4',inbound_source_ref:woSource}},
    ]);
    await commit(w,stock.id);
    const workOrders=verifyResponse(await request(app).get(scoped('materials/work-orders',`&inbound_source_ref=${woSource}`)).set('Cookie',r.cookie),200);
    expect(workOrders.items).toContainEqual(expect.objectContaining({work_order_ref:woSource,required_quantity:'4.000000',source_batch_id:stock.id}));
    const {rows:[woEvent]}=await pool.query<{id:string}>(`SELECT id::text FROM workflow_outbox
      WHERE batch_id=$1 AND warehouse_id=$2 AND mode='UJI'`,[linkedInbound.batchId,warehouseId]);
    expect(woEvent).toBeDefined();
    const stopDelivery=startWorkflowDelivery(pool);
    try {
      await expect.poll(async()=>{
        const inbox=verifyResponse(await request(app).get(scoped('notifications')).set('Cookie',r.cookie),200);
        return inbox.items.find((item:{notification_id:string})=>item.notification_id===woEvent.id);
      },{timeout:7000}).toMatchObject({target_type:'WORK_ORDER_REFERENCE',target_id:workOrders.items[0].source_record_id,
        message_code:'IMPORT_COMMIT_EXPECTED'});
      expect((await request(app).get(scoped(`inbound/orders/${linkedInbound.inbound_id}`)).set('Cookie',r.cookie)).status).toBe(403);
    } finally {
      await stopDelivery();
    }
    const countRow=(quantity:string)=>[{row_number:1,normalized:{material_code:'UJI-MAT-01',uom:'KG',is_counted:true,physical_quantity:quantity}}];
    const count=await inventoryFixture('COUNT',cutoff.id,'count-v1',countRow('8'));
    const countPreview=await commit(w,count.id);
    const planned=verifyResponse(await request(app).get(scoped('inventory/reconciliation',`&cutoff_id=${cutoff.id}`)).set('Cookie',w.cookie),200);
    const pair={stock_snapshot_id:planned.stock_snapshot_id,count_session_id:planned.count_session_id,pair_fingerprint:planned.pair_fingerprint};
    const run=verifyResponse(await request(app).post('/api/v1/inventory/reconciliations').set(headers(w)).send(pair),201);
    const saved=verifyResponse(await request(app).get(`/api/v1/inventory/reconciliations/${run.run_id}`).set('Cookie',w.cookie),200);
    expect(saved.lines[0]).toMatchObject({variance:'-2.000000',status:'DISCREPANCY'});
    const inventory = verifyResponse(await request(app).get(scoped('inventory/metrics', `&cutoff_ids=${cutoff.id}`))
      .set('Cookie', w.cookie), 200);
    expect(inventory.summary).toMatchObject({
      i_cover: { numerator: 1, denominator: 1, value: 100, unavailable_reason: null },
      i_exact: { numerator: 0, denominator: 1, value: 0 },
      i_repeat: { value: null, unavailable_reason: 'NO_LONGITUDINAL_COMPARISON' },
    });
    const doc=await PDFDocument.create(); doc.addPage();
    const proof=verifyResponse(await request(app).post('/api/v1/evidence').set(headers(w)).field('count_line_id',saved.lines[0].count_line_id)
      .attach('file',Buffer.from(await doc.save()),{filename:'count.pdf',contentType:'application/pdf'}),201);
    const opened=verifyResponse(await post(w,'inventory/discrepancy-cases',{line_id:saved.lines[0].line_id,reason:'Selisih hitung UJI'}),201);
    const action=`inventory/discrepancy-cases/${opened.id}/actions`;
    const assigned=verifyResponse(await post(w,action,{action:'ASSIGN',expected_version:opened.version,reason:'PIC Warehouse'}),200);
    const investigating=verifyResponse(await post(w,action,{action:'START_RESOLUTION',expected_version:assigned.version,reason:'Periksa bukti hitung'}),200);
    const ready=verifyResponse(await post(w,action,{action:'SUBMIT_REVIEW',expected_version:investigating.version,
      reason:'Sumber hitung perlu direvisi',evidence_ids:[proof.evidence_id]}),200);
    expect(verifyResponse(await post(verifier,action,{action:'RESOLVE',expected_version:ready.version,reason:'Bukti selisih dibaca'}),200).state).toBe('RESOLVED');

    const replacement=await inventoryFixture('COUNT',cutoff.id,'count-v2',countRow('10'),'count-v1');
    const replPreview=await preview(w,replacement.id);
    const submitted=verifyResponse(await post(w,'corrections',{workflow_kind:'COMMITTED',source_batch_id:count.id,
      replacement_batch_id:replacement.id,expected_source_preview_fingerprint:countPreview.fingerprint,
      replacement_preview_fingerprint:replPreview.fingerprint,evidence_reference:replacement.reference,reason:'Hasil hitung diverifikasi'}),201);
    const reviewPath=`corrections/${submitted.id}/review`;
    const reviewKey=randomUUID();
    const decision={decision:'APPROVED',expected_version:submitted.version,
      reason:'Reimport sah',preview_fingerprint:replPreview.fingerprint,warning_set_hash:replPreview.warning_set_hash};
    verifyResponse(await post(checker,reviewPath,decision,reviewKey),200);
    const stop=startReconciliationRecompute(pool);
    try {
      await expect.poll(async()=>(await pool.query('SELECT status FROM correction_recompute_jobs WHERE correction_id=$1',[submitted.id])).rows[0]?.status,
        {timeout:7000}).toBe('READY');
      const next=verifyResponse(await request(app).get(scoped(`inventory/reconciliation-revisions/${submitted.id}`)).set('Cookie',w.cookie),200);
      expect(next.summary.variance_count).toBe(0);
      const earlier=verifyResponse(await request(app).get(`/api/v1/inventory/reconciliations/${run.run_id}`).set('Cookie',w.cookie),200);
      expect(earlier).toMatchObject({source_revision_status:'SUPERSEDED_SOURCE',lines:[{variance:'-2.000000'}]});
      const stale=await request(app).post('/api/v1/inventory/reconciliations').set(headers(w)).send(pair);
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('PAIR_STALE');
    }finally {await stop();}

    if (process.env.SIRIS_RESTORE_DATABASE_URL) {
      const {rows:[taskProof]}=await pool.query<{id:string;recommendation_id:string}>(`SELECT id::text,recommendation_id::text FROM evidence
        WHERE recommendation_id IS NOT NULL AND created_by=$1 AND storage_state='READY' ORDER BY created_at DESC LIMIT 1`,[p.id]);
      expect(taskProof).toBeDefined();
      await verifyBackupRestore(async()=>{
        const restoredApp=createApp();
        const original=verifyResponse(await request(restoredApp).get(`/api/v1/inventory/reconciliations/${run.run_id}`)
          .set('Cookie',w.cookie),200);
        expect(original).toMatchObject({source_revision_status:'SUPERSEDED_SOURCE',lines:[{variance:'-2.000000'}]});
        const revision=verifyResponse(await request(restoredApp).get(scoped(`inventory/reconciliation-revisions/${submitted.id}`))
          .set('Cookie',w.cookie),200);
        expect(revision.summary.variance_count).toBe(0);
        const discrepancy=verifyResponse(await request(restoredApp).get(scoped(`inventory/discrepancy-cases/${opened.id}`))
          .set('Cookie',w.cookie),200);
        expect(discrepancy.state).toBe('RESOLVED');
        const inbox=verifyResponse(await request(restoredApp).get(scoped('notifications')).set('Cookie',r.cookie),200);
        const notice=inbox.items.find((item:{notification_id:string})=>item.notification_id===woEvent.id);
        expect(notice).toMatchObject({target_type:'WORK_ORDER_REFERENCE',message_code:'IMPORT_COMMIT_EXPECTED'});
        const download=await request(restoredApp).get(`/api/v1/evidence/${proof.evidence_id}/content`).set('Cookie',w.cookie);
        expect(download.status).toBe(200);
        await request(restoredApp).get(scoped(`workflow/evidence/${taskProof.id}/content`,
          `&recommendation_id=${taskProof.recommendation_id}`)).set('Cookie',p.cookie).expect(200);
        return {originalLines:original.lines,summary:revision.summary,caseState:discrepancy.state,notice};
      },async()=>{
        const replay=verifyResponse(await post(checker,reviewPath,decision,reviewKey),200);
        expect(replay).toMatchObject({state:'APPLIED',replayed:true});
      },'v2');
    }
    await getDbPool().query('DELETE FROM user_warehouses WHERE user_id=$1 AND warehouse_id=$2',[r.id,warehouseId]);
    await request(app).get(scoped('notifications')).set('Cookie',r.cookie).expect(403);
    expect((await post(r,`notifications/${woEvent.id}/read`,{})).status).toBe(403);
    expect((await getDbPool().query('SELECT read_at FROM notification_inbox WHERE recipient_id=$1 AND event_id=$2',
      [r.id,woEvent.id])).rows).toEqual([{read_at:null}]);
  },120_000);

  it('memisahkan filter janji dan waktu penerimaan pada batas tengah malam WIB',async()=>{
    const base=Date.now();
    const firstDay=jakartaBusinessDate(new Date(base-3*86_400_000));
    const nextDay=jakartaBusinessDate(new Date(base-2*86_400_000));
    const orderDay=jakartaBusinessDate(new Date(base-5*86_400_000));
    const ref=`V2-WIB-${tag}`;
    const source=await sourceOrder(ref,100,orderDay);
    const initial=await stage(p,'COMMITMENT',
      `inbound_source_ref,event_ref,event_type,promised_date,event_at\n${ref},PROMISE,INITIAL,${nextDay},${orderDay}T00:00:00.000000Z\n`,`${ref}-C`);
    await commit(p,initial);
    const receiving=await stage(w,'RECEIVING',
      'inbound_source_ref,event_ref,uom,received_quantity,received_at,is_closing,closing_reference\n'+
      `${ref},INITIAL-RECEIPT,KG,20,${firstDay}T16:59:59.999999Z,FALSE,\n`+
      `${ref},FINAL-RECEIPT,KG,80,${firstDay}T17:00:00.000000Z,TRUE,${ref}-CLOSE\n`,`${ref}-R`);
    await commit(w,receiving);
    const orders=async(filters:Record<string,string>)=>verifyResponse(await request(app).get(scoped('inbound/orders'))
      .query({inbound_id:source.inbound_id,as_of:today,...filters}).set('Cookie',p.cookie),200);
    for(const day of [firstDay,nextDay]){
      expect((await orders({promise_from:nextDay,promise_to:nextDay,receipt_from:day,receipt_to:day})).items)
        .toEqual([expect.objectContaining({inbound_id:source.inbound_id,effective_promised_date:nextDay,lifecycle:'FINAL'})]);
    }
    expect((await orders({promise_from:firstDay,promise_to:firstDay,receipt_from:firstDay,receipt_to:firstDay})).items).toEqual([]);
    expect((await orders({receipt_from:orderDay,receipt_to:orderDay})).items).toEqual([]);
  },30_000);

  it.each(['REJECTED','CANCELLED'] as const)('mempertahankan sumber UC-17 ketika permintaan %s',async(state)=>{
    const ref=`V2-${state}-${tag}`;
    const source=await sourceOrder(ref);
    const evidenceRef=`${ref}-EVIDENCE`;
    const candidate=await stage(p,'EXPECTED',
      `${expectedHeader}\n${ref},UJI-MAT-01,UJI-SUP-01,KG,${today},100,${today},${today},PO-${tag}\n`,evidenceRef);
    const submitted=verifyResponse(await post(p,'corrections',{workflow_kind:'COMMITTED',source_batch_id:source.batchId,
      source_row_id:source.source_row_id,replacement_batch_id:candidate,expected_source_preview_fingerprint:source.fingerprint,
      evidence_reference:evidenceRef,reason:'Ekspor revisi fixture UJI'}),201);
    const path=`corrections/${submitted.id}`;
    const decision={expected_version:submitted.version,reason:'Tidak menggunakan berkas pengganti'};
    expect((await post(checker,`${path}/review`,{...decision,expected_version:submitted.version+1,decision:'REJECTED'})).status).toBe(409);
    if(state==='REJECTED'){
      expect((await post(p,`${path}/review`,{...decision,decision:'REJECTED'})).status).toBe(403);
      expect(verifyResponse(await post(checker,`${path}/review`,{...decision,decision:'REJECTED'}),200).state).toBe(state);
    }else{
      expect(verifyResponse(await post(p,`${path}/cancellation`,decision),200).state).toBe(state);
    }
    const pool=getDbPool();
    const {rows:[original]}=await pool.query(`SELECT i.source_row_id::text,i.release_date,b.status,b.preview_fingerprint
      FROM inbound_references i JOIN staging_rows r ON r.id=i.source_row_id
      JOIN import_batches b ON b.id=r.batch_id WHERE i.id=$1`,[source.inbound_id]);
    expect(original).toMatchObject({source_row_id:source.source_row_id,release_date:null,
      status:'COMMITTED',preview_fingerprint:source.fingerprint});
    expect((await pool.query('SELECT status FROM import_batches WHERE id=$1',[candidate])).rows)
      .toEqual([{status:'CANCELLED'}]);
    expect((await pool.query('SELECT 1 FROM correction_recompute_jobs WHERE correction_id=$1',[submitted.id])).rowCount).toBe(0);
  },30_000);

  it.each(['SEPARATE_STORAGE','REPLACEMENT','ADDITION'] as const)('mengeksekusi dan memverifikasi disposisi %s tanpa retur',async(option)=>{
    const ref=`V2-${option}-${tag}`;
    await sourceOrder(ref);
    const received=option==='REPLACEMENT'?'110':'80';
    const receipt=await closing(ref,received);
    const evidence=await receiptEvidence(receipt);
    const now=()=>new Date().toISOString();
    const report=verifyResponse(await post(w,'damage-reports',{receipt_id:receipt,damaged_quantity:'5',
      uom:'KG',condition:'Kemasan rusak',occurred_at:now(),reason:'Inspeksi UJI',evidence_ids:[evidence]}),201);
    const path=`damage-reports/${report.damage_id}`;
    const disposition={expected_version:report.version,quantity:'5',uom:'KG',
      supplier_confirmation_ref:`SUP-${option}-${tag}`,reason:'Konfirmasi supplier UJI',evidence_ids:[evidence]};
    const initial=verifyResponse(await post(p,`${path}/dispositions`,{...disposition,option:'RETURN'}),201);
    const decision=verifyResponse(await post(p,`${path}/dispositions`,{...disposition,expected_version:initial.version,option}),201);
    expect(decision.decision_version).toBe(initial.decision_version+1);
    const execution={expected_version:decision.version,decision_version:decision.decision_version,
      execution_reference:`EXEC-${option}-${tag}`,quantity:'5',uom:'KG',
      executed_at:now(),condition:'Pelaksanaan sesuai disposisi',reason:'Bukti pelaksanaan UJI',evidence_ids:[evidence]};
    expect((await post(w,`${path}/executions`,{...execution,decision_version:initial.decision_version})).status).toBe(409);
    const executed=verifyResponse(await post(w,`${path}/executions`,execution),201);
    expect((await post(p,`${path}/dispositions`,{...disposition,expected_version:executed.version,option:'RETURN'})).status).toBe(409);
    const verified=verifyResponse(await post(verifier,`${path}/verifications`,{
      expected_version:executed.version,decision_version:decision.decision_version,execution_id:executed.execution_id,
      outcome:'VERIFIED',quantity:'5',uom:'KG',condition:'Kondisi sesuai bukti fisik',
      reason:'Verifikasi UJI',evidence_ids:[evidence]}),201);
    expect(verified).toMatchObject({state:'VERIFIED',return_id:null});
    const detail=verifyResponse(await request(app).get(scoped(path)).set('Cookie',p.cookie),200);
    expect(detail).toMatchObject({case_state:'RESOLVED',received_quantity:`${received}.000000`,
      good_quantity:received==='110'?'105.000000':'75.000000',returns:[]});
    expect(detail.decisions.map((item:{option:string})=>item.option)).toEqual([option,'RETURN']);
  },30_000);

  it('mengunggah bukti tanpa receipt, menolak bukti asing dan belum READY, lalu memverifikasi kasus secara independen',async()=>{
    const pool=getDbPool();
    const ref=`09R-CASE-${tag}`;
    const origin=await sourceOrder(ref);
    await closing(ref,'0');
    const body={inbound_id:origin.inbound_id,issue:'QUANTITY_MISMATCH',reason:'Penerimaan belum memenuhi jumlah'};
    const incident=verifyResponse(await post(p,'supplier-cases',body),201);
    const uploadPath=scoped('workflow/evidence',`&case_id=${incident.id}`);
    const actions=`supplier-cases/${incident.id}/actions`;
    const other=await actor('PURCHASING','unrelated_buyer');
    const bytes=await workflowDocument();
    await uploadWorkflowEvidence(other,uploadPath,bytes).expect(403);
    await uploadWorkflowEvidence(w,uploadPath,bytes).expect(403);
    await uploadWorkflowEvidence(p,uploadPath.replace('mode=UJI','mode=ACTUAL'),bytes).expect(422);
    await request(app).post('/api/v1/evidence').set(headers(p)).attach('file',bytes,{filename:'workflow.pdf',contentType:'application/pdf'}).expect(403);
    await request(app).post(uploadPath).set(headers(p)).attach('file',Buffer.from('not a PDF'),{filename:'invalid.pdf',contentType:'application/pdf'}).expect(422);
    const key=randomUUID();
    const created=verifyResponse(await uploadWorkflowEvidence(p,uploadPath,bytes,key),201);
    expect(created).toMatchObject({case_id:incident.id,receipt_id:null,status:'READY',replayed:false});
    expect(created).not.toHaveProperty('private_storage_key');
    expect(verifyResponse(await uploadWorkflowEvidence(p,uploadPath,bytes,key),201)).toMatchObject({evidence_id:created.evidence_id,replayed:true});
    const file=scoped(`workflow/evidence/${created.evidence_id}/content`,`&case_id=${incident.id}`);
    await request(app).get(file).set('Cookie',p.cookie).expect(200).expect('Cache-Control','private, no-store');
    await request(app).get(file).set('Cookie',other.cookie).expect(403);
    await request(app).get(file).set('Cookie',verifier.cookie).expect(404);
    await request(app).get(file.replace('mode=UJI','mode=ACTUAL')).set('Cookie',p.cookie).expect(422);

    const working=verifyResponse(await post(p,actions,{action:'ASSIGN',assignee_id:p.id,expected_version:incident.version,reason:'PIC kasus'}),200);
    const contact=verifyResponse(await post(p,actions,{action:'CONTACT',expected_version:working.version,
      channel:'EMAIL',occurred_at:new Date().toISOString(),summary:'Pemasok menyampaikan tindak lanjut',reason:'Konfirmasi pemasok',
      evidence_ids:[created.evidence_id]}),200);
    const resolving=verifyResponse(await post(p,actions,{action:'START_RESOLUTION',expected_version:contact.version,reason:'Siapkan pemeriksaan fisik'}),200);
    const submission={action:'SUBMIT_REVIEW',expected_version:resolving.version,review_lane:'PHYSICAL',reason:'Bukti hasil pemeriksaan'};
    await post(p,actions,submission).expect(400);

    const temporaryFailure=vi.spyOn(PrivateEvidenceStorage.prototype,'finalize').mockRejectedValueOnce(new Error('Temporary fixture failure'));
    const pending=await uploadWorkflowEvidence(p,uploadPath,bytes);
    temporaryFailure.mockRestore();
    const pendingId=verifyResponse(pending,202).evidence_id as string;
    await post(p,actions,{...submission,evidence_ids:[pendingId]}).expect(409);
    await request(app).get(file.replace(created.evidence_id,pendingId)).set('Cookie',p.cookie).expect(409);
    await pool.query('UPDATE evidence_upload_jobs SET runnable_at=clock_timestamp() WHERE id=$1',[pendingId]);
    await processEvidenceJob(pool,new PrivateEvidenceStorage(env.PRIVATE_STORAGE_ROOT,()=>{}),pendingId);
    await request(app).get(file.replace(created.evidence_id,pendingId)).set('Cookie',p.cookie).expect(200);

    const failedKey=randomUUID();
    const integrityFailure=vi.spyOn(PrivateEvidenceStorage.prototype,'finalize').mockRejectedValueOnce(new Error('EVIDENCE_INTEGRITY_FAILED'));
    const failed=await uploadWorkflowEvidence(p,uploadPath,bytes,failedKey);
    integrityFailure.mockRestore();
    expect(failed.status).toBe(409);
    const {rows:[failedJob]}=await pool.query<{id:string;state:string}>(
      'SELECT id::text,state FROM evidence_upload_jobs WHERE actor_id=$1 AND idempotency_key=$2',[p.id,failedKey],
    );
    expect(failedJob.state).toBe('FAILED');
    await post(p,actions,{...submission,evidence_ids:[failedJob.id]}).expect(409);
    await request(app).get(file.replace(created.evidence_id,failedJob.id)).set('Cookie',p.cookie).expect(409);

    const unrelatedRef=ref+'-UNRELATED';
    const unrelated=await sourceOrder(unrelatedRef);
    await closing(unrelatedRef);
    const second=verifyResponse(await post(p,'supplier-cases',{...body,inbound_id:unrelated.inbound_id}),201);
    const secondQuery=`&case_id=${second.id}`;
    await request(app).get(scoped(`workflow/evidence/${created.evidence_id}/content`,secondQuery)).set('Cookie',p.cookie).expect(404);
    const differentProof=verifyResponse(await uploadWorkflowEvidence(p,scoped('workflow/evidence',secondQuery),bytes),201);
    await post(p,actions,{...submission,evidence_ids:[differentProof.evidence_id]}).expect(409);

    const { rows:[otherWarehouse] }=await pool.query<{id:string}>(
      'INSERT INTO warehouses(code,name,is_active) VALUES($1,$2,true) RETURNING id::text',[`09R-${tag}`,'Gudang isolasi UJI'],
    );
    await pool.query('INSERT INTO user_warehouses(user_id,warehouse_id) VALUES($1,$3),($2,$3)',[p.id,w.id,otherWarehouse.id]);
    const crossRef=ref+'-CROSS';
    const cross=await sourceOrder(crossRef,100,today,otherWarehouse.id);
    await closing(crossRef,'80',otherWarehouse.id);
    const third=verifyResponse(await request(app).post(scoped('supplier-cases','',otherWarehouse.id)).set(headers(p))
      .send({...body,inbound_id:cross.inbound_id}),201);
    const thirdQuery=`&case_id=${third.id}`;
    const crossPath=scoped('workflow/evidence',thirdQuery,otherWarehouse.id);
    const crossProof=verifyResponse(await uploadWorkflowEvidence(p,crossPath,bytes),201);
    await post(p,actions,{...submission,evidence_ids:[crossProof.evidence_id]}).expect(409);
    await request(app).get(scoped(`workflow/evidence/${created.evidence_id}/content`,thirdQuery,otherWarehouse.id)).set('Cookie',p.cookie).expect(404);
    await pool.query('DELETE FROM user_warehouses WHERE warehouse_id=$1 AND user_id=ANY($2::uuid[])',[otherWarehouse.id,[p.id,w.id]]);
    await request(app).get(crossPath).set('Cookie',p.cookie).expect(403);

    const review=verifyResponse(await post(p,actions,{...submission,evidence_ids:[created.evidence_id]}),200);
    expect(review.state).toBe('READY_FOR_REVIEW');
    await request(app).get(file).set('Cookie',verifier.cookie).expect(200);
    const decision={action:'RESOLVE',expected_version:review.version,reason:'Pemeriksaan independen selesai'};
    await post(p,actions,decision).expect(403);
    expect(verifyResponse(await post(verifier,actions,decision),200).state).toBe('RESOLVED');
    const linked=await pool.query('SELECT 1 FROM case_action_evidence WHERE case_id=$1 AND case_version=$2 AND evidence_id=$3',
      [incident.id,review.version,created.evidence_id]);
    expect(linked.rowCount).toBe(1);
    const audit=verifyResponse(await request(app).get(scoped('audit/events',`&entity_type=EVIDENCE&entity_id=${created.evidence_id}`))
      .set('Cookie',p.cookie),200);
    expect(audit.events.map((event:{action:string})=>event.action)).toEqual(expect.arrayContaining(['evidence.accept','evidence.create','evidence.read']));
  },30_000);

  it('UC-08 membedakan bukti kedatangan UJI dari penutupan administratif dan memakai tanggal WIB', async () => {
    const ref = `V2-TIME-${tag}`;
    const files = JSON.parse(await readFile(new URL('../../database/fixtures/uji/delivery.team-uji.json',
      import.meta.url), 'utf8')) as Record<string, string[]>;
    for (const [kind, actor] of [['EXPECTED', p], ['COMMITMENT', p], ['RECEIVING', w]] as const) {
      const csv = files[kind].join('\n') + '\n';
      await commit(actor, await stage(actor, kind, csv, ref + '-' + kind));
    }
    const header = 'inbound_source_ref,event_ref,uom,received_quantity,received_at,is_closing,closing_reference,physical_delivery_ref';
    const metrics = verifyResponse(await request(app).get(scoped('inbound/metrics',
      '&date_from=2026-02-04&date_to=2026-02-04&as_of=2026-02-04')).set('Cookie', p.cookie), 200);
    expect(metrics).toMatchObject({ completion_time_basis: 'DOCUMENTED_UJI', metrics: {
      otd_r: { value: 50, denominator: 2 }, otd_c: { value: 50, denominator: 2 },
      s_lead: { value: 2, denominator: 2 }, quantity_mismatch_rate: { value: 50, denominator: 2 },
    } });
    const invalid = await request(app).post('/api/v1/imports').set(headers(w))
      .field('metadata', JSON.stringify({kind:'RECEIVING', warehouse_id:warehouseId, mode:'UJI',
        contract_version:'proposed-0.1', source_name:'invalid.csv', source_reference:ref+'-INVALID'}))
      .attach('file', Buffer.from(`${header}\n${ref},EMPTY,KG,0,2026-02-03T17:00:00Z,TRUE,CLOSE,POD\n`),
        {filename:'invalid.csv',contentType:'text/csv'});
    expect(invalid.status).toBe(422);
  });

  it('menutup pekerjaan koreksi stok tanpa pasangan pada percobaan kelima', async () => {
    const pool = getDbPool();
    const {rows:[cutoff]} = await pool.query(`INSERT INTO cutoff_contexts(warehouse_id,cutoff_date,cutoff_time,mode,status)
      VALUES($1,$2,'22:45','UJI','SIMULATED') RETURNING id`, [warehouseId, today]);
    const balance = (quantity: string) => [{row_number:1,component:'balance',
      normalized:{material_code:'UJI-MAT-01',uom:'KG',system_quantity:quantity}}];
    const source = await inventoryFixture('STOCK', cutoff.id, 'unpaired-v1', balance('29'));
    const original = await commit(w, source.id);
    const replacement = await inventoryFixture('STOCK', cutoff.id, 'unpaired-v2', balance('31'), 'unpaired-v1');
    const revision = await preview(w, replacement.id);
    const correction = verifyResponse(await post(w, 'corrections', {workflow_kind:'COMMITTED',source_batch_id:source.id,
      replacement_batch_id:replacement.id,expected_source_preview_fingerprint:original.fingerprint,
      replacement_preview_fingerprint:revision.fingerprint,evidence_reference:replacement.reference,reason:'Perbaikan saldo UJI'}),201);
    verifyResponse(await post(checker, `corrections/${correction.id}/review`, {decision:'APPROVED',
      expected_version:correction.version,reason:'Saldo diverifikasi',preview_fingerprint:revision.fingerprint,
      warning_set_hash:revision.warning_set_hash}),200);
    for (let attempt = 1; attempt <= 5; attempt++) {
      await pool.query('UPDATE correction_recompute_jobs SET available_at=clock_timestamp() WHERE correction_id=$1', [correction.id]);
      const stop = startReconciliationRecompute(pool);
      try {
        await expect.poll(async () => (await pool.query(
          'SELECT status,attempts,failure_code FROM correction_recompute_jobs WHERE correction_id=$1', [correction.id])).rows[0])
          .toMatchObject({attempts:attempt, status:attempt < 5 ? 'PENDING' : 'FAILED',
            failure_code:attempt < 5 ? null : expect.stringMatching(/PAIR|BASIS/)});
      } finally { await stop(); }
    }
  });
});
