import { reactive } from 'vue';

export type ConfirmVariant = 'primary' | 'danger';

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmVariant;
}

export const confirmState = reactive<{
  open: boolean;
  request: ConfirmRequest | null;
}>({
  open: false,
  request: null,
});

let resolver: ((value: boolean) => void) | null = null;

export function confirmDialog(request: ConfirmRequest): Promise<boolean> {
  if (resolver) {
    resolver(false);
    resolver = null;
  }
  confirmState.request = request;
  confirmState.open = true;
  return new Promise<boolean>((resolve) => {
    resolver = resolve;
  });
}

export function settleConfirm(value: boolean) {
  const resolve = resolver;
  resolver = null;
  confirmState.open = false;
  confirmState.request = null;
  resolve?.(value);
}
