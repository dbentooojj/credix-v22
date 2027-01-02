import assert from "node:assert/strict";
import test from "node:test";
import { buildCalendarDays, reconcileCalendar, syncReceivablesCalendar } from "./receivables-calendar.service";
import { prisma } from "../lib/prisma";

const today = "2027-01-02";
const tomorrow = "2027-01-03";
const marker = "a123";
const base = "https://credix.example";
const first = {
  client: { id: 1, name: "Joana" }, dueDate: new Date(today), amount: 130.45, payments: [{ amount: 30.15 }],
};
const days = buildCalendarDays([first], base, marker);
const event = {
  ...days.get(today)!, id: "cred1a12301", etag: "v1", organizer: { self: true }, status: "confirmed",
};

test("um alerta privado às 8h por data, com saldo em centavos agrupado por cliente", () => {
  const result = buildCalendarDays([
    first, { ...first, amount: 50, payments: [] },
    { ...first, client: { id: 2, name: "Ana" }, amount: 60.55 },
    { ...first, client: { id: 3, name: "Quitada" }, amount: 30.15 },
    { ...first, dueDate: new Date(tomorrow) },
  ], base, marker);
  assert.equal(result.size, 2);
  const day = result.get(today)!;
  assert.match(day.summary, /3 parcelas • R\$\s180,70/);
  assert.doesNotMatch(day.summary, /Joana|Ana/);
  assert.match(day.description, /Joana — R\$\s150,30\nAna — R\$\s30,40/);
  assert.doesNotMatch(day.description, /Quitada/);
  assert.ok(day.description.endsWith(base + "/app/parcelas"));
  assert.equal(day.visibility, "private");
  assert.equal(day.transparency, "transparent");
  assert.deepEqual(day.start, { dateTime: today + "T08:00:00", timeZone: "America/Sao_Paulo" });
  assert.deepEqual(day.reminders, { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] });
  assert.match(result.get(tomorrow)!.summary, /1 parcela •/);
});

test("consulta só a agenda principal e lê todas as páginas antes de criar", async t => {
  const mock = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    const query = new URL(url);
    assert.equal(query.pathname, "/calendar/v3/calendars/primary/events");
    assert.equal(query.searchParams.get("privateExtendedProperty"), "credixReceivables=" + marker);
    assert.equal(options.method, undefined);
    if (!query.searchParams.has("pageToken")) return Response.json({ items: [], nextPageToken: "token" });
    return Response.json({ items: [{
      ...event, start: { ...event.start, dateTime: event.start.dateTime + "-03:00" },
    }] });
  });
  assert.deepEqual(await reconcileCalendar("fake", marker, today, days), { created: 0, updated: 0, removed: 0 });
  assert.equal(mock.mock.callCount(), 2);
});

test("atualiza pagamento parcial, remove quitação e recria após mudança de vencimento", async t => {
  const writes: string[] = [];
  const items = [event];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (!options.method) return Response.json({ items });
    writes.push(options.method);
    if (options.method !== "POST") {
      assert.ok(url.endsWith("/" + event.id));
      assert.equal(new Headers(options.headers).get("If-Match"), "v1");
    }
    if (options.method === "PATCH") assert.match(JSON.parse(String(options.body)).summary, /90,30/);
    if (options.method === "POST") {
      const created = JSON.parse(String(options.body));
      assert.match(created.id, /^cred1a123[0-9a-v]+$/);
      assert.equal(created.extendedProperties.private.credixDate, tomorrow);
    }
    return new Response(null, { status: 204 });
  });
  const partial = buildCalendarDays([{ ...first, payments: [{ amount: 40.15 }] }], base, marker);
  await reconcileCalendar("fake", marker, today, partial);
  const moved = buildCalendarDays([{ ...first, dueDate: new Date(tomorrow) }], base, marker);
  await reconcileCalendar("fake", marker, today, moved);
  assert.deepEqual(writes, ["PATCH", "DELETE", "POST"]);
});

test("não apaga eventos pessoais, de outro dono, compartilhados, recorrentes ou passados", async t => {
  const items = [
    { ...event, id: "pessoal" },
    { ...event, extendedProperties: undefined },
    { ...event, extendedProperties: { private: { credixReceivables: "outro", credixDate: today } } },
    { ...event, extendedProperties: { private: { credixReceivables: marker, credixDate: "2027-01-01" } } },
    { ...event, attendees: [{}] }, { ...event, recurrence: ["RRULE:FREQ=WEEKLY"] },
    { ...event, organizer: { self: false } },
  ];
  const mock = t.mock.method(globalThis, "fetch", async () => Response.json({ items }));
  await reconcileCalendar("fake", marker, today, new Map());
  assert.equal(mock.mock.callCount(), 1);
});

test("falha de leitura não cria eventos nem registra conteúdo da resposta", async t => {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response("privado", { status: 403 }));
  await assert.rejects(reconcileCalendar("fake", marker, today, days), { message: "Google Agenda — HTTP 403" });
  assert.equal(mock.mock.callCount(), 1);
});

test("resposta perdida e listagem desatualizada usam o mesmo ID após reinício", async t => {
  const ids: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (options.method === "POST") {
      ids.push(JSON.parse(String(options.body)).id);
      if (ids.length === 1) throw new Error("Conexão encerrada");
      return new Response(null, { status: 409 });
    }
    if (url.endsWith("/" + ids[0])) return Response.json({ ...event, id: ids[0] });
    return Response.json({ items: [] });
  });
  await assert.rejects(reconcileCalendar("fake", marker, today, days), /Conexão/);
  t.mock.method(Date, "now", () => 1);
  const result = await reconcileCalendar("fake", marker, today, days);
  assert.deepEqual(ids, ["cred1a123202701020", "cred1a123202701020"]);
  assert.equal(result.created, 0);
});

test("estorno cria outro ID apenas após confirmar exclusão do anterior", async t => {
  const ids: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (options.method === "POST") {
      ids.push(JSON.parse(String(options.body)).id);
      return new Response(null, { status: ids.length === 1 ? 409 : 200 });
    }
    if (url.endsWith("/" + ids[0])) return Response.json({ status: "cancelled" });
    return Response.json({ items: [] });
  });
  assert.equal((await reconcileCalendar("fake", marker, today, days)).created, 1);
  assert.deepEqual(ids, ["cred1a123202701020", "cred1a123202701021"]);
});

test("preserva a primeira ocorrência e remove apenas a duplicata gerenciada pelo Credix", async t => {
  const writes: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (!options.method) return Response.json({ items: [event, { ...event, id: "cred1a12302" }] });
    writes.push(options.method + " " + url.split("/").pop());
    return new Response(null, { status: 204 });
  });
  assert.equal((await reconcileCalendar("fake", marker, today, days)).removed, 1);
  assert.deepEqual(writes, ["DELETE cred1a12302"]);
});

test("isola parcelas, clientes, empréstimos e pagamentos do proprietário configurado", async t => {
  const config = {
    GOOGLE_CALENDAR_OWNER_EMAIL: "owner@example.org", APP_BASE_URL: base,
    GOOGLE_CALENDAR_CLIENT_ID: "fake.apps.googleusercontent.com",
    GOOGLE_CALENDAR_CLIENT_SECRET: "fake", GOOGLE_CALENDAR_REFRESH_TOKEN: "fake",
  };
  const previous = process.env;
  process.env = { ...previous, ...config };
  t.after(() => { process.env = previous; });
  const findUnique = prisma.user.findUnique;
  const findMany = prisma.installment.findMany;
  t.after(() => {
    prisma.user.findUnique = findUnique;
    prisma.installment.findMany = findMany;
  });
  // Os delegates do Prisma usam Proxy e não expõem descritores para mock.method.
  Object.assign(prisma.user, { findUnique: async ({ where }: any) => {
    assert.deepEqual(where, { email: config.GOOGLE_CALENDAR_OWNER_EMAIL });
    return { id: 11 };
  } });
  Object.assign(prisma.installment, { findMany: async ({ where, select }: any) => {
    assert.equal(where.ownerUserId, 11);
    assert.equal(where.loan.ownerUserId, 11);
    assert.equal(where.client.ownerUserId, 11);
    assert.equal(select.payments.where.ownerUserId, 11);
    assert.deepEqual(where.status.in, ["PENDENTE", "ATRASADO"]);
    assert.ok(where.dueDate.gte instanceof Date);
    return [];
  } });
  const mock = t.mock.method(globalThis, "fetch", async (url: string) =>
    Response.json(url.includes("oauth2") ? { access_token: "fake", expires_in: 3600 } : { items: [] }));
  await syncReceivablesCalendar();
  assert.equal(mock.mock.callCount(), 2);
  await syncReceivablesCalendar();
  assert.equal(mock.mock.callCount(), 3);
  mock.mock.mockImplementationOnce(async () => Response.json({ error: "invalid_grant" }, { status: 400 }));
  await assert.rejects(syncReceivablesCalendar({ ...config, GOOGLE_CALENDAR_REFRESH_TOKEN: "another" }), /expirada ou revogada/);
  delete process.env.GOOGLE_CALENDAR_OWNER_EMAIL;
  await assert.rejects(syncReceivablesCalendar(), /GOOGLE_CALENDAR_OWNER_EMAIL/);
  assert.equal(mock.mock.callCount(), 4);
});
