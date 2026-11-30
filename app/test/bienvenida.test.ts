/**
 * Bienvenida "Elegí qué seguís" (de a una, por grupo o todas) y avisos: de todo lo que se sigue o solo de algunas,
 * ofrecidos al terminar la bienvenida o al seguir la primera categoría.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import App from '../src/App.vue';
import FollowChooser from '../src/components/FollowChooser.vue';
import NotificationsCard from '../src/components/NotificationsCard.vue';
import { routes } from '../src/router.ts';
import { closeChooser } from '../src/lib/chooser.ts';
import { enablePush, pushSupport } from '../src/lib/push.ts';
import { estimateText, upcomingSessionCount } from '../src/lib/onboarding.ts';
import { useScheduleStore } from '../src/stores/schedule.ts';
import { useSettingsStore } from '../src/stores/settings.ts';
import { NOW, scheduleFixture, statusFixture } from './helpers.ts';

vi.mock('../src/lib/push.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/push.ts')>()),
  pushSupport: vi.fn(() => 'ok'),
  enablePush: vi.fn(async () => undefined),
  syncPush: vi.fn(async () => undefined),
  resyncPushIfStale: vi.fn(async () => undefined),
}));

let pinia: Pinia;
let wrapper: VueWrapper | undefined;

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useScheduleStore().$patch({ schedule: scheduleFixture(), status: statusFixture(), now: NOW });
  vi.mocked(pushSupport).mockReturnValue('ok');
  vi.mocked(enablePush).mockReset().mockResolvedValue(undefined);
  closeChooser();
  document.body.innerHTML = '';
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

const enabledIds = () => scheduleFixture().series.filter((s) => s.enabled).map((s) => s.id);

async function mountChooser(purpose: 'bienvenida' | 'editar' | 'avisos' = 'bienvenida') {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push('/');
  wrapper = mount(FollowChooser, { props: { open: true, purpose }, global: { plugins: [pinia, router], stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}
const chip = (w: VueWrapper, group: string, name: string) =>
  w.get(`[data-test="chooser-group-${group}"]`).findAll('.chooser-chip').find((b) => b.text() === name)!;
const btn = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().includes(text))!;

describe('preferencias', () => {
  it('seguir varias de una vez conserva el orden de las que ya se seguían y suma las nuevas al final', () => {
    const s = useSettingsStore();
    s.$patch({ followedSeries: ['tc', 'f1', 'motogp'] });
    s.setFollowedSeries(['motogp', 'wec', 'tc']);
    expect(s.followedSeries).toEqual(['tc', 'motogp', 'wec']);
  });

  it('"solo de algunas": avisa de las elegidas que se siguen (dejar de seguir una también deja de avisarla)', () => {
    const s = useSettingsStore();
    s.$patch({ followedSeries: ['tc', 'f1', 'motogp'] });
    expect(s.notifySeriesIds).toEqual(['f1', 'motogp', 'tc']);
    s.setNotifyScope('elegidas', ['f1', 'tc']);
    expect(s.notifySeriesIds).toEqual(['f1', 'tc']);
    s.toggleFollow('f1');
    expect(s.notifySeriesIds).toEqual(['tc']);
    s.setNotifyScope('seguidas');
    expect(s.notifySeriesIds).toEqual(['motogp', 'tc']);
  });

  it('estima cuántos avisos serían en la semana', () => {
    const sessions = [
      { seriesId: 'f1', startUtc: '2026-11-14T16:00:00Z' },
      { seriesId: 'f1', startUtc: '2026-11-25T16:00:00Z' }, // fuera de los 7 días
      { seriesId: 'tc', startUtc: '2026-11-15T16:00:00Z' },
      { seriesId: 'tc', startUtc: '2026-11-14T10:00:00Z' }, // ya pasó
    ];
    expect(upcomingSessionCount(sessions, ['f1', 'tc'], NOW)).toBe(2);
    expect(upcomingSessionCount(sessions, ['f1'], NOW)).toBe(1);
    expect(estimateText(2)).toBe('Unos 2 avisos en los próximos 7 días.');
    expect(estimateText(1)).toBe('1 aviso en los próximos 7 días.');
    expect(estimateText(0)).toContain('No corren en los próximos 7 días');
  });
});

describe('Bienvenida: elegir qué seguir', () => {
  it('muestra las populares primero y después cada grupo; "Seguir todas" marca todas', async () => {
    vi.mocked(pushSupport).mockReturnValue('no-worker');
    const w = await mountChooser();
    expect(w.get('[role="dialog"]').attributes('aria-label')).toBe('Elegí qué seguís');
    const groups = w.findAll('.chooser-group').map((g) => g.attributes('data-test'));
    expect(groups[0]).toBe('chooser-group-populares');
    expect(groups.length).toBeGreaterThan(2);
    // (Dentro de la hoja los elementos se vuelven a crear al cambiar: se buscan de nuevo cada vez.)
    const save = () => w.get('[data-test="chooser-save"]');
    expect(save().text()).toBe('Elegí al menos una');
    expect(save().attributes('disabled')).toBeDefined();

    await w.get('[data-test="chooser-all"]').trigger('click');
    const n = enabledIds().length;
    expect(w.get('[data-test="chooser-all"]').text()).toBe(`Seguís todas (${n})`);
    expect(save().text()).toBe(`Seguir ${n} categorías`);
    // Todavía no se aplicó nada: recién al confirmar.
    expect(useSettingsStore().followedSeries).toEqual([]);
    await save().trigger('click');
    expect([...useSettingsStore().followedSeries].sort()).toEqual([...enabledIds()].sort());
    expect(useSettingsStore().onboarded).toBe(true);
    // Sin avisos disponibles en esta publicación, termina acá.
    expect(w.emitted('close')![0]).toEqual([`Listo: seguís ${n} categorías.`]);
  });

  it('de a una o un grupo entero ("Todas" / "Ninguna"); la misma categoría se marca en todos lados', async () => {
    vi.mocked(pushSupport).mockReturnValue('no-worker');
    const w = await mountChooser();
    await chip(w, 'populares', 'F1').trigger('click');
    expect(chip(w, 'f1-fia', 'F1').attributes('aria-pressed')).toBe('true');
    const motos = () => w.get('[data-test="chooser-group-moto"]');
    await motos().get('.chooser-group-toggle').trigger('click');
    expect(motos().findAll('.chooser-chip').every((c) => c.attributes('aria-pressed') === 'true')).toBe(true);
    expect(motos().get('.chooser-group-toggle').text()).toBe('Ninguna');
    const motoCount = motos().findAll('.chooser-chip').length;
    expect(w.get('[data-test="chooser-save"]').text()).toBe(`Seguir ${1 + motoCount} categorías`);
    await motos().get('.chooser-group-toggle').trigger('click');
    expect(w.get('[data-test="chooser-save"]').text()).toBe('Seguir 1 categoría');
  });

  it('cerrar o "Ahora no" no sigue nada y no vuelve a aparecer', async () => {
    const w = await mountChooser();
    await chip(w, 'populares', 'TC').trigger('click');
    await btn(w, 'Ahora no').trigger('click');
    expect(useSettingsStore().followedSeries).toEqual([]);
    expect(useSettingsStore().onboarded).toBe(true);
    expect(w.emitted('close')![0]).toEqual(['']);
  });
});

describe('Bienvenida: avisos', () => {
  async function toNotifyStep(names: string[]) {
    const w = await mountChooser();
    for (const name of names) await chip(w, 'populares', name).trigger('click');
    await w.get('[data-test="chooser-save"]').trigger('click');
    expect(w.find('[data-test="chooser-notify"]').exists()).toBe(true);
    return w;
  }

  it('después de elegir, ofrece avisar de todo lo que se sigue (recomendado), con cuántos avisos serían', async () => {
    const w = await toNotifyStep(['F1', 'TC', 'MotoGP']);
    expect(w.get('[role="dialog"]').attributes('aria-label')).toBe('Avisos');
    expect(w.text()).toContain('De todo lo que seguís');
    expect(w.text()).toContain('Recomendado');
    expect(w.text()).toContain('3 categorías');
    const expected = upcomingSessionCount(scheduleFixture().sessions, ['f1', 'tc', 'motogp'], NOW);
    expect(w.get('[data-test="notify-estimate"]').text()).toBe(estimateText(expected));

    await w.get('[data-test="notify-enable"]').trigger('click');
    await flushPromises();
    expect(enablePush).toHaveBeenCalledWith({ seriesIds: ['f1', 'motogp', 'tc'], leadMinutes: 30, timeZone: useSettingsStore().timeZone });
    expect(useSettingsStore()).toMatchObject({ notifyEnabled: true, notifyAsked: true, notifyMode: 'seguidas' });
    expect(w.emitted('close')![0]).toEqual(['Avisos activados: te avisamos 30 minutos antes de cada sesión.']);
  });

  it('"Solo de algunas": arrancan todas marcadas, se destilda lo que sobra y se avisa solo de esas', async () => {
    const w = await toNotifyStep(['F1', 'TC', 'MotoGP']);
    await w.findAll('input[type="radio"]')[1]!.setValue(true);
    const chips = w.get('[data-test="notify-chips"]').findAll('button');
    expect(chips.map((c) => c.attributes('aria-pressed'))).toEqual(['true', 'true', 'true']);
    await chips.find((c) => c.text() === 'MotoGP')!.trigger('click');
    await w.get('select').setValue('60');
    await w.get('[data-test="notify-enable"]').trigger('click');
    await flushPromises();
    expect(enablePush).toHaveBeenCalledWith(expect.objectContaining({ seriesIds: ['f1', 'tc'], leadMinutes: 60 }));
    expect(useSettingsStore()).toMatchObject({ notifyMode: 'elegidas', notifyLead: 60 });
    expect(useSettingsStore().notifySeriesIds).toEqual(['f1', 'tc']);
    expect(w.emitted('close')![0]).toEqual(['Avisos activados: te avisamos 1 hora antes de cada sesión.']);
  });

  it('con una sola categoría no hace falta elegir: dice de cuál y cuántos avisos serían', async () => {
    const w = await toNotifyStep(['TC']);
    expect(w.find('.notify-scope').exists()).toBe(false);
    const expected = upcomingSessionCount(scheduleFixture().sessions, ['tc'], NOW);
    expect(w.get('[data-test="notify-single"]').text()).toBe(`De TC. ${estimateText(expected)}`);
  });

  it('"Ahora no": no activa nada y no se vuelve a ofrecer', async () => {
    const w = await toNotifyStep(['F1', 'TC']);
    await btn(w, 'Ahora no').trigger('click');
    expect(enablePush).not.toHaveBeenCalled();
    expect(useSettingsStore()).toMatchObject({ notifyEnabled: false, notifyAsked: true });
  });

  it('si no se da el permiso, lo dice y deja reintentar', async () => {
    vi.mocked(enablePush).mockRejectedValueOnce(new Error('No se dio permiso para mostrar avisos.'));
    const w = await toNotifyStep(['F1', 'TC']);
    await w.get('[data-test="notify-enable"]').trigger('click');
    await flushPromises();
    expect(w.get('[role="alert"]').text()).toBe('No se dio permiso para mostrar avisos.');
    expect(useSettingsStore().notifyEnabled).toBe(false);
    expect(w.emitted('close')).toBeUndefined();
    expect(w.get('[data-test="notify-enable"]').attributes('disabled')).toBeUndefined();
  });

  it('en el iPhone sin instalar explica cómo activarlos', async () => {
    vi.mocked(pushSupport).mockReturnValue('ios-install');
    const w = await toNotifyStep(['F1']);
    expect(w.text()).toContain('Agregar a inicio');
    expect(w.find('[data-test="notify-enable"]').exists()).toBe(false);
  });
});

describe('Elegir categorías desde Siguiendo', () => {
  it('arranca con las que ya se siguen y permite quitar (sin ofrecer avisos ya ofrecidos)', async () => {
    useSettingsStore().$patch({ followedSeries: ['f1', 'tc'], notifyAsked: true, onboarded: true });
    const w = await mountChooser('editar');
    expect(w.get('[role="dialog"]').attributes('aria-label')).toBe('Categorías que seguís');
    expect(chip(w, 'populares', 'F1').attributes('aria-pressed')).toBe('true');
    await chip(w, 'populares', 'F1').trigger('click');
    await chip(w, 'populares', 'MotoGP').trigger('click');
    expect(w.get('[data-test="chooser-save"]').text()).toBe('Guardar');
    await w.get('[data-test="chooser-save"]').trigger('click');
    expect(useSettingsStore().followedSeries).toEqual(['tc', 'motogp']);
    expect(w.find('[data-test="chooser-notify"]').exists()).toBe(false);
    expect(w.emitted('close')![0]).toEqual(['']);
  });
});

describe('App: cuándo aparece', () => {
  async function mountApp(path = '/') {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push(path);
    // Sin red: los datos ya están en el store.
    useScheduleStore().load = vi.fn(async () => undefined);
    wrapper = mount(App, { global: { plugins: [pinia, router], stubs: { teleport: true, RouterView: true } } });
    await flushPromises();
    return wrapper;
  }
  const dialog = (w: VueWrapper) => w.find('[role="dialog"]');

  it('la primera vez, en la Agenda, sin nada seguido', async () => {
    const w = await mountApp();
    expect(dialog(w).attributes('aria-label')).toBe('Elegí qué seguís');
  });

  it('no aparece sobre un enlace compartido, ni a quien ya sigue algo o ya la vio', async () => {
    expect(dialog(await mountApp('/categorias')).exists()).toBe(false);
    wrapper!.unmount();
    useSettingsStore().$patch({ followedSeries: ['f1'] });
    expect(dialog(await mountApp()).exists()).toBe(false);
    wrapper!.unmount();
    useSettingsStore().$patch({ followedSeries: [], onboarded: true });
    expect(dialog(await mountApp()).exists()).toBe(false);
  });

  it('un enlace compartido: antes de resolver la ruta el router dice "/", y no por eso aparece', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    useScheduleStore().load = vi.fn(async () => undefined);
    // La app se monta antes de que la primera navegación termine (como al abrir un enlace).
    wrapper = mount(App, { global: { plugins: [pinia, router], stubs: { teleport: true, RouterView: true } } });
    await nextTick();
    expect(dialog(wrapper).exists()).toBe(false);
    await router.push('/categoria/f1');
    await flushPromises();
    expect(dialog(wrapper).exists()).toBe(false);
  });

  it('al seguir la primera categoría (fuera de la bienvenida) ofrece los avisos, una sola vez', async () => {
    useSettingsStore().$patch({ onboarded: true });
    const w = await mountApp('/categorias');
    useSettingsStore().toggleFollow('f1');
    await nextTick();
    await flushPromises();
    expect(dialog(w).attributes('aria-label')).toBe('Avisos');
    await btn(w, 'Ahora no').trigger('click');
    await flushPromises();
    expect(dialog(w).exists()).toBe(false);
    // Deja de seguir y vuelve a seguir: ya se ofreció.
    useSettingsStore().toggleFollow('f1');
    await nextTick();
    useSettingsStore().toggleFollow('tc');
    await nextTick();
    await flushPromises();
    expect(dialog(w).exists()).toBe(false);
  });

  it('al terminar la bienvenida muestra la confirmación arriba', async () => {
    vi.mocked(pushSupport).mockReturnValue('no-worker');
    const w = await mountApp();
    await w.findAll('.chooser-chip').find((b) => b.text() === 'F1')!.trigger('click');
    await w.get('[data-test="chooser-save"]').trigger('click');
    await flushPromises();
    expect(dialog(w).exists()).toBe(false);
    expect(w.get('[data-test="flash"]').text()).toContain('Listo: seguís 1 categoría.');
  });
});

describe('Ajustes → Avisos', () => {
  it('permite elegir "Solo de algunas" con las categorías que se siguen', async () => {
    useSettingsStore().$patch({ followedSeries: ['f1', 'tc', 'motogp'] });
    const router = createRouter({ history: createMemoryHistory(), routes });
    wrapper = mount(NotificationsCard, { global: { plugins: [pinia, router] } });
    await flushPromises();
    expect(wrapper.text()).toContain('De todo lo que seguís');
    await wrapper.findAll('input[type="radio"]')[1]!.setValue(true);
    expect(useSettingsStore().notifyMode).toBe('elegidas');
    expect(useSettingsStore().notifyChosen).toEqual(['f1', 'tc', 'motogp']);
    await wrapper.get('[data-test="notify-chips"]').findAll('button')[0]!.trigger('click');
    expect(useSettingsStore().notifySeriesIds).toEqual(['motogp', 'tc']);
    expect(wrapper.text()).toContain('Categorías: MotoGP, TC.');
  });
});
