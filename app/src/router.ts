import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router';
import AgendaView from './views/AgendaView.vue';

/** meta.root: pantalla de la barra inferior (título grande, sin botón Volver). */
export const routes: RouteRecordRaw[] = [
  { path: '/', name: 'agenda', component: AgendaView, meta: { title: 'Agenda', root: true } },
  {
    path: '/noticias',
    name: 'noticias',
    component: () => import('./views/NewsView.vue'),
    meta: { title: 'Noticias', root: true },
  },
  {
    path: '/categorias',
    name: 'categorias',
    component: () => import('./views/CategoriesView.vue'),
    meta: { title: 'Categorías', root: true },
  },
  {
    path: '/categoria/:seriesId',
    name: 'categoria',
    component: () => import('./views/CategoryView.vue'),
    meta: { title: 'Categoría' },
  },
  {
    path: '/evento/:eventId',
    name: 'evento',
    component: () => import('./views/EventView.vue'),
    meta: { title: 'Evento' },
  },
  {
    path: '/piloto/:driverId',
    name: 'piloto',
    component: () => import('./views/DriverView.vue'),
    meta: { title: 'Piloto' },
  },
  {
    path: '/equipo/:teamId',
    name: 'equipo',
    component: () => import('./views/TeamView.vue'),
    meta: { title: 'Equipo' },
  },
  {
    path: '/circuito/:circuitId',
    name: 'circuito',
    component: () => import('./views/CircuitView.vue'),
    meta: { title: 'Circuito' },
  },
  {
    path: '/circuitos',
    name: 'circuitos',
    component: () => import('./views/CircuitsView.vue'),
    meta: { title: 'Circuitos' },
  },
  {
    path: '/siguiendo',
    name: 'siguiendo',
    component: () => import('./views/FollowingView.vue'),
    meta: { title: 'Siguiendo', root: true },
  },
  {
    path: '/buscar',
    name: 'buscar',
    component: () => import('./views/SearchView.vue'),
    meta: { title: 'Buscar', root: true },
  },
  {
    path: '/en-vivo',
    name: 'en-vivo',
    component: () => import('./views/LiveView.vue'),
    meta: { title: 'En vivo' },
  },
  {
    path: '/calendario',
    name: 'calendario',
    component: () => import('./views/CalendarView.vue'),
    meta: { title: 'Calendario' },
  },
  { path: '/exportar', name: 'exportar', component: () => import('./views/ExportView.vue'), meta: { title: 'Exportar' } },
  { path: '/auditoria', name: 'auditoria', component: () => import('./views/AuditView.vue'), meta: { title: 'Auditoría' } },
  { path: '/ajustes', name: 'ajustes', component: () => import('./views/SettingsView.vue'), meta: { title: 'Ajustes' } },
  // Direcciones de la versión anterior.
  {
    path: '/campeonatos/:seriesId?',
    redirect: (to) =>
      to.params.seriesId
        ? { path: `/categoria/${String(to.params.seriesId)}`, query: { tab: to.query.tab === 'resultados' ? 'resultados' : 'tabla' } }
        : { path: '/categorias' },
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

/**
 * Historial con hash: funciona en la raíz del dominio propio, bajo una sub-ruta (GitHub Pages) y al recargar
 * cualquier pantalla. Sin base fija: usa la ruta en la que se abrió la página, así el mismo build sirve en las dos
 * direcciones (la app se compila con base relativa, ver vite.config.ts).
 */
export function createAppRouter() {
  return createRouter({
    history: createWebHashHistory(),
    routes,
    scrollBehavior(_to, _from, saved) {
      return saved ?? { top: 0 };
    },
  });
}
