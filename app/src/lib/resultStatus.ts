/**
 * Estados de una fila de resultados ("DNF", "DISQUALIFIED", "Accident"…) y diferencias en vueltas, para mostrarlos
 * cortos y en castellano. Cada fuente los escribe a su manera: en la tabla tienen que entrar en una columna angosta.
 */

/** Código corto de cada estado conocido, por su texto sin espacios ni guiones y en mayúsculas. */
const CODES: Record<string, string> = {
  DNF: 'DNF',
  RET: 'DNF',
  RT: 'DNF',
  RETIRED: 'DNF',
  DIDNOTFINISH: 'DNF',
  NOTONRESTARTGRID: 'DNF',
  DNS: 'DNS',
  NS: 'DNS',
  NOTSTARTED: 'DNS',
  DIDNOTSTART: 'DNS',
  DSQ: 'DSQ',
  DQ: 'DSQ',
  DISQUALIFIED: 'DSQ',
  EXC: 'EXC',
  EXCLUDED: 'EXC',
  NC: 'NC',
  NOTCLASSIFIED: 'NC',
  OUTOFLAPS: 'NC',
  DNQ: 'DNQ',
  WD: 'WD',
  WITHDRAWN: 'WD',
};

/** Qué quiere decir cada código (para el texto de ayuda al tocar o pasar por encima). */
const MEANINGS: Record<string, string> = {
  DNF: 'Abandonó',
  DNS: 'No largó',
  DSQ: 'Descalificado',
  EXC: 'Excluido',
  NC: 'No clasificado',
  DNQ: 'No clasificó a la carrera',
  WD: 'Se retiró antes de largar',
};

/** Casos con un significado más preciso que el de su código. */
const SPECIFIC: Record<string, string> = {
  NOTONRESTARTGRID: 'No largó la relargada',
  OUTOFLAPS: 'No completó las vueltas necesarias',
};

const keyOf = (status: string) => status.replace(/[\s_-]+/g, '').toUpperCase();

/** Código corto para la columna de puesto ("DISQUALIFIED" → "DSQ"); null si el estado no tiene uno conocido. */
export function statusCode(status: string | undefined): string | null {
  if (!status) return null;
  return CODES[keyOf(status)] ?? null;
}

/** El estado en palabras ("DSQ" → "Descalificado"); el texto tal cual si no es un código conocido. */
export function statusMeaning(status: string | undefined): string {
  if (!status) return '';
  const key = keyOf(status);
  const code = CODES[key];
  return SPECIFIC[key] ?? (code ? MEANINGS[code] : undefined) ?? status;
}

/** "+1 Lap" / "+9 laps" (algunas fuentes) → "+1 vuelta" / "+9 vueltas", como el resto. */
export function lapsGapText(gap: string): string {
  const m = /^\+\s*(\d+)\s*laps?$/i.exec(gap.trim());
  if (!m) return gap;
  return `+${m[1]} ${m[1] === '1' ? 'vuelta' : 'vueltas'}`;
}

interface StatusRow {
  pos: number | null;
  status?: string;
  time?: string;
  gap?: string;
}

/**
 * Columna de tiempo: el tiempo, la diferencia o, sin puesto y sin un código conocido, el estado (que no entra en la
 * columna de puesto). Un estado con código ya se ve en el puesto y no se repite.
 */
export function resultTimeText(row: StatusRow): string {
  if (row.time) return row.time;
  if (row.gap) return lapsGapText(row.gap);
  if (row.pos === null && row.status && !statusCode(row.status)) return row.status;
  return '';
}
