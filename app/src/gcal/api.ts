/** Cliente mínimo de la API REST de Google Calendar v3 (fetch + token OAuth). */
import { CALENDAR_NAME, type GcalEventBody } from './mapping.ts';
import type { CalendarEvent } from './audit.ts';

const API = 'https://www.googleapis.com/calendar/v3';

export class GcalError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'GcalError';
  }
}

interface CalendarListEntry {
  id: string;
  summary?: string;
  summaryOverride?: string;
  accessRole?: string;
  primary?: boolean;
  deleted?: boolean;
  backgroundColor?: string;
}

/** Un calendario del usuario en el que la app puede escribir. */
export interface CalendarChoice {
  id: string;
  /** Nombre como lo ve el usuario en Google Calendar. */
  name: string;
  /** El calendario principal de la cuenta. */
  primary: boolean;
  /** Se llama como el calendario sugerido ("Deporte Motor"). */
  suggested: boolean;
  color?: string;
}

const WRITE_ROLES = ['owner', 'writer'];

/** Esperas entre reintentos de un pedido que falló por algo pasajero (cada una, más hasta 250 ms al azar). */
export const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];

/**
 * ¿El error es pasajero y conviene reintentar? Límite de ritmo de Google (429, o 403 con ese motivo) o servidor
 * caído (5xx). Un 403 por falta de permiso NO se reintenta: va a fallar igual.
 */
export function isTransient(status: number, reason = ''): boolean {
  if (status === 429 || (status >= 500 && status <= 504)) return true;
  return status === 403 && (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded');
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface GoogleErrorBody {
  error?: { message?: string; errors?: Array<{ reason?: string }> };
}

function toChoice(c: CalendarListEntry): CalendarChoice {
  const name = (c.summaryOverride || c.summary || c.id).trim();
  return { id: c.id, name, primary: c.primary === true, suggested: name === CALENDAR_NAME, ...(c.backgroundColor ? { color: c.backgroundColor } : {}) };
}

/** Orden de la lista para elegir: primero el sugerido, después el principal, el resto por nombre. */
export function sortCalendars(list: CalendarChoice[]): CalendarChoice[] {
  const rank = (c: CalendarChoice) => (c.suggested ? 0 : c.primary ? 1 : 2);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'es'));
}

export class CalendarApi {
  constructor(
    private readonly token: string,
    private readonly fetchFn: typeof fetch = (...args) => fetch(...args),
    /** Espera entre reintentos (se reemplaza en las pruebas). */
    private readonly wait: (ms: number) => Promise<void> = sleep,
  ) {}

  /**
   * Un pedido a la API. Lo que falla por algo pasajero (corte de red, límite de ritmo, 5xx) se reintenta con
   * esperas crecientes: una carga de muchas sesiones no tiene que quedar a medias por un tropiezo.
   */
  private async request<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    for (let attempt = 0; ; attempt++) {
      const delay = RETRY_DELAYS_MS[attempt];
      let res: Response;
      try {
        res = await this.fetchFn(`${API}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.token}`,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      } catch {
        // fetch rechaza cuando no hay red (o el sistema pausó la app en medio del pedido).
        if (delay === undefined) throw new GcalError('No se pudo conectar con Google Calendar. Revisá la conexión.');
        await this.wait(delay + Math.random() * 250);
        continue;
      }
      if (res.status === 204) return { status: 204, data: undefined as T };
      const data = (await res.json().catch(() => ({}))) as T & GoogleErrorBody;
      if (res.ok) return { status: res.status, data };
      if (res.status === 401) throw new GcalError('La sesión de Google venció. Volvé a iniciar sesión.', 401);
      if (delay !== undefined && isTransient(res.status, data.error?.errors?.[0]?.reason)) {
        await this.wait(delay + Math.random() * 250);
        continue;
      }
      throw new GcalError(data.error?.message ?? `Error ${res.status} de Google Calendar`, res.status);
    }
  }

  /** Calendarios de la cuenta en los que se puede escribir (propios o compartidos con permiso de edición). */
  async listWritableCalendars(): Promise<CalendarChoice[]> {
    const out: CalendarChoice[] = [];
    let pageToken: string | undefined;
    do {
      const q = new URLSearchParams({ maxResults: '250', minAccessRole: 'writer' });
      if (pageToken) q.set('pageToken', pageToken);
      const { data } = await this.request<{ items?: CalendarListEntry[]; nextPageToken?: string }>(
        'GET',
        `/users/me/calendarList?${q}`,
      );
      for (const c of data.items ?? []) if (!c.deleted) out.push(toChoice(c));
      pageToken = data.nextPageToken;
    } while (pageToken);
    return out;
  }

  /** ¿El calendario sigue en la cuenta y se puede escribir en él? (pudo borrarse o perder el permiso). */
  async canWrite(calendarId: string): Promise<boolean> {
    try {
      const { data } = await this.request<CalendarListEntry>('GET', `/users/me/calendarList/${encodeURIComponent(calendarId)}`);
      return !data.deleted && WRITE_ROLES.includes(data.accessRole ?? '');
    } catch (e) {
      if (e instanceof GcalError && e.status === 404) return false;
      throw e;
    }
  }


  async listEvents(calendarId: string, timeMin: string, timeMax: string): Promise<CalendarEvent[]> {
    const out: CalendarEvent[] = [];
    let pageToken: string | undefined;
    do {
      const q = new URLSearchParams({
        timeMin,
        timeMax,
        singleEvents: 'true',
        showDeleted: 'false',
        maxResults: '2500',
      });
      if (pageToken) q.set('pageToken', pageToken);
      const { data } = await this.request<{ items?: CalendarEvent[]; nextPageToken?: string }>(
        'GET',
        `/calendars/${encodeURIComponent(calendarId)}/events?${q}`,
      );
      out.push(...(data.items ?? []));
      pageToken = data.nextPageToken;
    } while (pageToken);
    return out;
  }

  async insertEvent(calendarId: string, body: GcalEventBody): Promise<CalendarEvent> {
    const { data } = await this.request<CalendarEvent>('POST', `/calendars/${encodeURIComponent(calendarId)}/events`, body);
    return data;
  }

  async updateEvent(calendarId: string, eventId: string, body: GcalEventBody): Promise<CalendarEvent> {
    const { data } = await this.request<CalendarEvent>(
      'PUT',
      `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
      body,
    );
    return data;
  }

  /** Inserta; si el id ya existe (409, incluso un evento borrado), lo actualiza. */
  async upsertEvent(calendarId: string, body: GcalEventBody): Promise<'insertado' | 'actualizado'> {
    try {
      await this.insertEvent(calendarId, body);
      return 'insertado';
    } catch (e) {
      if (e instanceof GcalError && e.status === 409) {
        await this.updateEvent(calendarId, body.id, body);
        return 'actualizado';
      }
      throw e;
    }
  }

  async deleteEvent(calendarId: string, eventId: string): Promise<void> {
    try {
      await this.request('DELETE', `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`);
    } catch (e) {
      if (e instanceof GcalError && e.status === 410) return; // ya estaba borrado
      throw e;
    }
  }
}
