import { computed } from 'vue';
import { useRoute } from 'vue-router';
import type { Permission } from '@siris/contracts';
import { sessionStore } from '../session/session-context';

export function useManagementContext() {
  const route = useRoute();
  const warehouse = computed(() => sessionStore.state.activeWarehouseId);
  const inScope = computed(() => sessionStore.state.role === 'MANAGEMENT' && sessionStore.state.mode === 'UJI' &&
    !!warehouse.value && (!route.query.warehouse_id || route.query.warehouse_id === warehouse.value));
  const id = computed(() => inScope.value && typeof route.params.id === 'string' ? route.params.id : null);
  const allowed = (permission: Permission) => inScope.value && sessionStore.hasPermission(permission);
  return { route, warehouse, inScope, id, allowed };
}
