import { ApiClientError, apiClient } from './client';
import type { SupplierCaseDetail } from './purchasing-contracts';
import type { DamageDetail, OrderDetail } from './warehouse-contracts';

type UjiScope = { warehouse_id: string; mode: 'UJI' };

export async function readPurchasingOrder(id: string, scope: UjiScope, signal: AbortSignal) {
  const { data } = await apiClient.get<OrderDetail>('/inbound/orders/' + encodeURIComponent(id), {
    params: scope, signal, responseFormat: 'envelope',
  });
  if (data.inbound_id !== id || data.warehouse_id !== scope.warehouse_id || data.mode !== scope.mode) throw new Error('Cakupan pesanan berubah.');
  return data;
}

export async function readPurchasingDamage(id: string, scope: UjiScope, signal: AbortSignal) {
  const { data } = await apiClient.get<DamageDetail>('/damage-reports/' + encodeURIComponent(id), {
    params: scope, signal, responseFormat: 'envelope',
  });
  if (data.id !== id || data.warehouse_id !== scope.warehouse_id) throw new Error('Cakupan laporan berubah.');
  return data;
}

export async function readPurchasingCase(id: string, scope: UjiScope, signal: AbortSignal) {
  const { data } = await apiClient.get<SupplierCaseDetail>('/supplier-cases/' + encodeURIComponent(id), {
    params: scope, signal, responseFormat: 'envelope',
  });
  if (data.id !== id || data.warehouse_id !== scope.warehouse_id) throw new Error('Cakupan kasus berubah.');
  return data;
}

export async function readAvailableOrder(id: string, scope: UjiScope, signal: AbortSignal) {
  try {
    return await readPurchasingOrder(id, scope, signal);
  } catch (cause) {
    if (cause instanceof ApiClientError && cause.statusCode === 404) return null;
    throw cause;
  }
}
