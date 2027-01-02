import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { dateToIso, DEFAULT_TIME_ZONE, getIsoTodayInTimeZone } from "../lib/date-time";
import { prisma } from "../lib/prisma";

const settings = z.object({
  GOOGLE_CALENDAR_OWNER_EMAIL: z.string().trim().email(),
  GOOGLE_CALENDAR_CLIENT_ID: z.string().trim().endsWith(".apps.googleusercontent.com"),
  GOOGLE_CALENDAR_CLIENT_SECRET: z.string().trim().min(1),
  GOOGLE_CALENDAR_REFRESH_TOKEN: z.string().trim().min(1),
  APP_BASE_URL: z.string().url().refine(value => /^https?:\/\//.test(value)),
});

const eventsUrl = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = (cents: number) => currency.format(cents / 100);
type Amount = Prisma.Decimal | number;
const cents = (value: Amount) => Math.round(Number(value) * 100);
const digest = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);

type Row = {
  dueDate: Date;
  amount: Amount;
  payments: { amount: Amount }[];
  client: { id: number; name: string };
};

type DailyTotal = { count: number; total: number; clients: Map<number, { name: string; value: number }> };

export function buildCalendarDays(rows: Row[], baseUrl: string, marker: string) {
  const days = new Map<string, DailyTotal>();
  for (const row of rows) {
    const value = cents(row.amount) - row.payments.reduce((sum, p) => sum + cents(p.amount), 0);
    if (value <= 0) continue;
    const date = dateToIso(row.dueDate);
    const day: DailyTotal = days.get(date) ?? { count: 0, total: 0, clients: new Map() };
    day.count++;
    day.total += value;
    const name = row.client.name.replace(/[<>\r\n]/g, " ").trim();
    const previous = day.clients.get(row.client.id)?.value ?? 0;
    day.clients.set(row.client.id, { name, value: previous + value });
    days.set(date, day);
  }

  const link = new URL("/app/parcelas", baseUrl).href;
  return new Map(Array.from(days, ([date, day]) => {
    const lines = Array.from(day.clients.values(), client => `${client.name} — ${money(client.value)}`);
    const details = lines.join("\n");
    const description = details.length > 6000 ? details.slice(0, 5999) + "…" : details;
    const event = {
      summary: `Credix — ${day.count} ${day.count === 1 ? "parcela" : "parcelas"} • ${money(day.total)}`,
      description: `${description}\n\nTotal a receber — ${money(day.total)}\n${link}`,
      start: { dateTime: `${date}T08:00:00`, timeZone: DEFAULT_TIME_ZONE },
      end: { dateTime: `${date}T08:10:00`, timeZone: DEFAULT_TIME_ZONE },
      visibility: "private",
      transparency: "transparent",
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] },
      extendedProperties: { private: { credixReceivables: marker, credixDate: date } },
    };
    return [date, event] as const;
  }));
}

type DayEvent = ReturnType<typeof buildCalendarDays> extends Map<string, infer T> ? T : never;
type GoogleEvent = Partial<DayEvent> & {
  id: string; etag: string; status: string; organizer?: { self: boolean };
  attendees?: unknown[]; recurrence?: string[]; recurringEventId?: string;
};

function sameEvent(current: GoogleEvent, expected: DayEvent) {
  // A API devolve a hora com o deslocamento UTC do fuso solicitado na listagem.
  const alerts = current.reminders?.overrides;
  return current.summary === expected.summary && current.description === expected.description
    && current.start?.dateTime?.slice(0, 19) === expected.start.dateTime
    && current.end?.dateTime?.slice(0, 19) === expected.end.dateTime
    && current.visibility === expected.visibility && current.transparency === expected.transparency
    && current.reminders?.useDefault === false && alerts?.length === 1
    && alerts[0].method === "popup" && alerts[0].minutes === 0;
}

export class CalendarError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

async function request(url: string, options: RequestInit) {
  const response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    if (response.status === 401) cachedToken = undefined;
    if (url === tokenUrl && response.status === 400) {
      const error = await response.json().catch(() => null);
      if (error?.error === "invalid_grant") {
        throw new CalendarError("Autorização expirada ou revogada. Autorize novamente no Google.", 400);
      }
    } else {
      await response.body?.cancel();
    }
    throw new CalendarError(`Google ${url === tokenUrl ? "OAuth" : "Agenda"} — HTTP ${response.status}`, response.status);
  }
  return response;
}

const tokenUrl = "https://oauth2.googleapis.com/token";
let cachedToken: { value: string; until: number; key: string } | undefined;

async function accessToken(config: z.infer<typeof settings>) {
  const key = digest(config.GOOGLE_CALENDAR_CLIENT_ID + config.GOOGLE_CALENDAR_REFRESH_TOKEN);
  if (cachedToken?.key === key && cachedToken.until > Date.now()) return cachedToken.value;
  const response = await request(tokenUrl, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: config.GOOGLE_CALENDAR_CLIENT_ID,
      client_secret: config.GOOGLE_CALENDAR_CLIENT_SECRET,
      refresh_token: config.GOOGLE_CALENDAR_REFRESH_TOKEN,
    }),
  });
  const data = z.object({ access_token: z.string().min(1), expires_in: z.number() }).parse(await response.json());
  cachedToken = { key, value: data.access_token, until: Date.now() + (data.expires_in - 120) * 1000 };
  return data.access_token;
}

export async function reconcileCalendar(token: string, marker: string, today: string, days: Map<string, DayEvent>) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const query = new URLSearchParams({
    privateExtendedProperty: `credixReceivables=${marker}`,
    timeZone: DEFAULT_TIME_ZONE,
    timeMin: `${today}T00:00:00Z`,
    showDeleted: "false",
    maxResults: "2500",
  });
  const existing = new Map<string, GoogleEvent[]>();
  const protectedDates = new Set<string>();
  // Finalizar a leitura antes de alterar a coleção paginada.
  for (;;) {
    const response = await request(`${eventsUrl}?${query}`, { headers });
    const page = await response.json() as { items: GoogleEvent[]; nextPageToken?: string };
    for (const event of page.items) {
      const props = event.extendedProperties?.private;
      if (props?.credixReceivables !== marker || !/^\d{4}-\d{2}-\d{2}$/.test(props.credixDate)
        || props.credixDate < today || !event.id.startsWith(`cred1${marker}`)
        || event.status === "cancelled") continue;
      if (!event.etag || !event.organizer?.self || event.attendees?.length
        || event.recurrence || event.recurringEventId) {
        protectedDates.add(props.credixDate);
        continue;
      }
      const events = existing.get(props.credixDate) ?? [];
      events.push(event);
      existing.set(props.credixDate, events);
    }
    if (!page.nextPageToken) break;
    query.set("pageToken", page.nextPageToken);
  }

  const result = { created: 0, updated: 0, removed: 0 };
  let writes = 0;
  async function write(method: string, event?: GoogleEvent, body?: object) {
    if (writes++ > 0) await pause(250);
    const url = event ? `${eventsUrl}/${encodeURIComponent(event.id)}` : eventsUrl;
    const response = await request(url, {
      method, headers: event ? { ...headers, "If-Match": event.etag } : headers,
      body: body && JSON.stringify(body),
    });
    await response.body?.cancel();
  }

  for (const date of [...new Set([...days.keys(), ...existing.keys()])].sort()) {
    if (protectedDates.has(date)) continue;
    const expected = days.get(date);
    const events = existing.get(date) ?? [];
    const current = expected && events.shift();
    for (const obsolete of events) {
      await write("DELETE", obsolete);
      result.removed++;
    }
    if (!expected) continue;
    if (!current) {
      // Repetir o mesmo ID mesmo depois de uma falha de rede ou reinício.
      // Avançar a geração somente quando o Google confirmar a exclusão do ID anterior.
      const prefix = `cred1${marker}${date.replaceAll("-", "")}`;
      for (let generation = 0; ; generation++) {
        if (generation >= 32) throw new CalendarError("Limite de recriações da mesma data atingido.");
        const id = prefix + generation.toString(32);
        try {
          await write("POST", undefined, { id, ...expected });
          result.created++;
          break;
        } catch (error) {
          if (!(error instanceof CalendarError) || error.status !== 409) throw error;
        }
        try {
          const response = await request(`${eventsUrl}/${id}`, { headers });
          const found = await response.json() as GoogleEvent;
          if (found.status === "cancelled") continue;
          if (found.extendedProperties?.private?.credixReceivables === marker
            && found.extendedProperties.private.credixDate === date) break;
          throw new CalendarError("Conflito de ID na agenda. Evento preservado.");
        } catch (error) {
          if (!(error instanceof CalendarError) || error.status !== 410) throw error;
        }
      }
    } else if (!sameEvent(current, expected)) {
      await write("PATCH", current, expected);
      result.updated++;
    }
  }
  return result;
}

export async function syncReceivablesCalendar(input: NodeJS.ProcessEnv = process.env) {
  const parsed = settings.safeParse(input);
  if (!parsed.success) {
    throw new CalendarError("Configuração inválida em " + parsed.error.issues.map(i => i.path[0]).join(", "));
  }
  const config = parsed.data;
  const owner = await prisma.user.findUnique({
    where: { email: config.GOOGLE_CALENDAR_OWNER_EMAIL }, select: { id: true },
  });
  if (!owner) throw new CalendarError("Conta do Credix não encontrada. Confira GOOGLE_CALENDAR_OWNER_EMAIL.");
  const today = getIsoTodayInTimeZone(DEFAULT_TIME_ZONE);
  const ownerUserId = owner.id;
  const rows = await prisma.installment.findMany({
    where: {
      ownerUserId, dueDate: { gte: new Date(today + "T00:00:00Z") },
      status: { in: ["PENDENTE", "ATRASADO"] },
      client: { ownerUserId }, loan: { ownerUserId, status: { notIn: ["QUITADO", "PERDIDO"] } },
    },
    select: {
      dueDate: true, amount: true, client: { select: { id: true, name: true } },
      payments: { where: { ownerUserId }, select: { amount: true } },
    },
    orderBy: [{ dueDate: "asc" }, { client: { name: "asc" } }, { id: "asc" }],
  });
  const marker = digest(`credix-v22:${new URL(config.APP_BASE_URL).origin}:${owner.id}`);
  const days = buildCalendarDays(rows, config.APP_BASE_URL, marker);
  return reconcileCalendar(await accessToken(config), marker, today, days);
}
