import { reactive } from 'vue';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  variant: ToastVariant;
  title: string;
  message?: string;
}

export interface ToastInput {
  variant?: ToastVariant;
  title: string;
  message?: string;
  durationMs?: number;
}

export const toastState = reactive<{ items: ToastItem[] }>({ items: [] });

let sequence = 0;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function dismissToast(id: number) {
  const timer = timers.get(id);
  if (timer) {
    clearTimeout(timer);
    timers.delete(id);
  }
  const index = toastState.items.findIndex((item) => item.id === id);
  if (index >= 0) toastState.items.splice(index, 1);
}

export function pushToast(input: ToastInput): number {
  const id = ++sequence;
  toastState.items.push({
    id,
    variant: input.variant ?? 'info',
    title: input.title,
    message: input.message,
  });
  if (input.durationMs !== 0) {
    const timer = setTimeout(() => dismissToast(id), input.durationMs ?? 6000);
    timers.set(id, timer);
  }
  return id;
}
