/**
 * Hoja para elegir qué seguir y los avisos (FollowChooser): hay una sola, en App.vue, y cualquier vista la abre con
 * openChooser.
 * - 'bienvenida': la primera vez, sin nada seguido. Categorías y después avisos.
 * - 'editar': sumar o quitar varias categorías de una vez.
 * - 'avisos': solo el ofrecimiento de avisos (al seguir la primera categoría).
 */
import { reactive } from 'vue';

export type ChooserPurpose = 'bienvenida' | 'editar' | 'avisos';

export const chooserState = reactive({ open: false, purpose: 'bienvenida' as ChooserPurpose });

export function openChooser(purpose: ChooserPurpose): void {
  chooserState.purpose = purpose;
  chooserState.open = true;
}

export function closeChooser(): void {
  chooserState.open = false;
}
