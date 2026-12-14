// Unit tests: no Monica needed. `npm test` builds first.
import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../dist/config.js";
import { nextOccurrence, birthdate, contactSummary, localDay, note, call, journalEntry } from "../dist/format.js";
import { Resolver } from "../dist/resolve.js";
import { TOOLS } from "../dist/server.js";
import { zodToJsonSchema } from "../dist/schema.js";

test("configuration: the 1.x variable names work, and mistakes are explained", () => {
  const c = loadConfig({ MONICA_API_TOKEN: "t", MONICA_BASE_URL: "https://crm.example.com" });
  assert.equal(c.MONICA_TOKEN_TYPE, "bearer");
  assert.equal(c.MCP_TRANSPORT, "stdio");
  assert.throws(() => loadConfig({}), /MONICA_API_TOKEN: required: a Monica API token.*MONICA_API_TOKEN_FILE/s);
  assert.equal(loadConfig({ MONICA_API_TOKEN_FILE: "/run/token" }).MONICA_API_TOKEN_FILE, "/run/token");
  assert.throws(() => loadConfig({ MONICA_API_TOKEN: "t", MONICA_TOKEN_TYPE: "legacy" }), /MONICA_USER_TOKEN/);
  assert.throws(() => loadConfig({ MONICA_API_TOKEN: "t", MCP_TRANSPORT: "http" }), /needs MCP_BEARER_TOKEN/);
  assert.equal(loadConfig({ MONICA_API_TOKEN: "t", MCP_TRANSPORT: "http", MCP_BEARER_TOKEN: "b", PORT: "7011" }).PORT, 7011);
});

test("a token file is read, and read again when it changes", async () => {
  const { MonicaClient } = await import("../dist/monica.js");
  const { mkdtempSync, writeFileSync, utimesSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const file = join(mkdtempSync(join(tmpdir(), "token-")), "token");
  writeFileSync(file, "first\n");
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { seen.push(init.headers.Authorization); return new Response(JSON.stringify({ data: {} }), { status: 200 }); };
  try {
    const m = new MonicaClient({ MONICA_BASE_URL: "http://monica", MONICA_API_TOKEN_FILE: file, MONICA_TOKEN_TYPE: "bearer", MONICA_TIMEOUT_MS: 1000 });
    await m.req("GET", "/me");
    writeFileSync(file, "second");
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    await m.req("GET", "/me");
    assert.deepEqual(seen, ["Bearer first", "Bearer second"]);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("every tool has a flat object schema, a description and annotations", () => {
  assert.equal(TOOLS.length, 14);
  for (const t of TOOLS) {
    const s = zodToJsonSchema(t.input);
    assert.equal(s.type, "object", t.name);
    assert.ok(!s.oneOf && !s.anyOf && !s.allOf, `${t.name}: no top-level oneOf/anyOf/allOf`);
    assert.ok(t.description.length > 80, `${t.name}: describe its actions`);
    assert.equal(typeof t.annotations.readOnlyHint, "boolean", t.name);
    assert.match(t.name, /^monica_[a-z_]+$/);
    if (s.properties.action) assert.ok(s.required.includes("action"), `${t.name}: action is required`);
  }
});

test("deleting needs confirm: true in every tool that deletes", () => {
  for (const t of TOOLS) {
    const s = zodToJsonSchema(t.input);
    const actions = s.properties.action?.enum ?? [];
    if (actions.includes("delete")) {
      assert.throws(() => t.input.parse({ action: "delete", id: 1, kind: "gift", contact: "x" }), /confirm/, t.name);
    }
  }
});

test("reminders: the next date a repeating reminder comes round on", () => {
  const today = "2026-10-05";
  assert.equal(nextOccurrence({ initial_date: "2026-12-01", frequency_type: "one_time" }, today), "2026-12-01");
  assert.equal(nextOccurrence({ initial_date: "2026-01-01", frequency_type: "one_time" }, today), null);
  assert.equal(nextOccurrence({ initial_date: "2026-01-05", frequency_type: "week", frequency_number: 2 }, today), "2026-10-12");
  assert.equal(nextOccurrence({ initial_date: "1990-10-04", frequency_type: "year", frequency_number: 1 }, today), "2027-10-04");
  assert.equal(nextOccurrence({ initial_date: "2026-08-31", frequency_type: "month", frequency_number: 1 }, today), "2026-10-31");
  assert.equal(nextOccurrence({ initial_date: "2026-08-31", frequency_type: "month", frequency_number: 1 }, "2026-09-02"), "2026-09-30");
  assert.equal(nextOccurrence({ initial_date: "2024-02-29", frequency_type: "year", frequency_number: 1 }, "2025-01-01"), "2025-02-28");
});

test("birthdates: full, without a year, or age-based", () => {
  assert.equal(birthdate({ dates: { birthdate: { date: "1815-12-10T00:00:00Z", is_year_unknown: false } } }), "1815-12-10");
  assert.equal(birthdate({ dates: { birthdate: { date: "2026-12-26T00:00:00Z", is_year_unknown: true } } }), "--12-26");
  assert.equal(birthdate({ dates: { birthdate: { date: null } } }), null);
  assert.deepEqual(contactSummary({ id: 1, complete_name: "Ada", first_name: "Ada", tags: [], is_dead: false }), { id: 1, name: "Ada", first_name: "Ada" });
});

function fakeMonica(contacts, catalogs = {}) {
  const calls = [];
  return {
    calls,
    async page(path, q) {
      calls.push(`${path}?${q.query ?? ""}`);
      return { data: contacts.filter((c) => c.complete_name.toLowerCase().includes(String(q.query).toLowerCase())) };
    },
    async list(path) {
      calls.push(path);
      return catalogs[path] ?? [];
    },
  };
}

test("contacts by name: exact matches win, ties are refused with ids, answers are remembered", async () => {
  const m = fakeMonica([
    { id: 1, first_name: "Sam", last_name: "Lee", complete_name: "Sam Lee" },
    { id: 2, first_name: "Sam", last_name: "Leeson", complete_name: "Sam Leeson" },
    { id: 3, first_name: "Samuel", last_name: "Lee", complete_name: "Samuel Lee", nickname: "Sammy" },
  ]);
  const r = new Resolver(m);
  assert.deepEqual(await r.contact("sam lee"), { id: 1, name: "Sam Lee" });
  await r.contact("Sam Lee");
  assert.equal(m.calls.filter((c) => c.startsWith("/contacts")).length, 1, "the second lookup is remembered");
  await assert.rejects(r.contact("Sam"), /matches 2 contacts: Sam Lee \(id 1\); Sam Leeson \(id 2\)/);
  await assert.rejects(r.contact("Nobody"), /no contact matches "Nobody"/);
  assert.deepEqual(await r.contact(42), { id: 42, name: "" }, "an id costs no request");
});

test("contacts by name: a near match must carry every word asked for", async () => {
  // Monica's search matches on any part of a name: "Mila Testman" finds Zed Testman
  const zed = { id: 20, first_name: "Zed", last_name: "Testman", complete_name: "Zed Testman" };
  const r = new Resolver({ async page() { return { data: [zed] }; } });
  await assert.rejects(r.contact("Mila Testman"), /no contact matches "Mila Testman"/);
  assert.deepEqual(await r.contact("Zed Test"), { id: 20, name: "Zed Testman" });
});

test("reference names: case and underscores don't matter, and unknown names list the choices", async () => {
  const m = fakeMonica([], {
    "/relationshiptypes": [{ id: 18, name: "bestfriend", name_reverse_relationship: "bestfriend" }, { id: 8, name: "parent", name_reverse_relationship: "child" }, { id: 9, name: "child", name_reverse_relationship: "parent" }],
    "/contactfieldtypes": [{ id: 1, name: "Email", type: "email" }],
  });
  const r = new Resolver(m);
  assert.equal((await r.relationshipType("Child")).id, 9, "child, not parent (whose reverse is child)");
  assert.equal((await r.contactFieldType("EMAIL")).id, 1);
  await assert.rejects(r.relationshipType("nemesis"), /no relationship type "nemesis". Choose one of: bestfriend, parent, child/);
});

test("pets, emotions and life events: names to Monica's fixed ids", async () => {
  const { fixedId, PET_CATEGORIES, EMOTIONS, LIFE_EVENT_TYPES } = await import("../dist/resolve.js");
  assert.equal(PET_CATEGORIES.length, 11);
  assert.equal(EMOTIONS.length, 133);
  assert.equal(LIFE_EVENT_TYPES.length, 43);
  assert.equal(fixedId(PET_CATEGORIES, "pet type", "Dog"), 4);
  assert.equal(fixedId(PET_CATEGORIES, "pet type", "small animal"), 10);
  assert.equal(fixedId(EMOTIONS, "emotion", "relief"), 48);
  assert.equal(fixedId(EMOTIONS, "emotion", "dread"), 133);
  assert.equal(fixedId(LIFE_EVENT_TYPES, "life event type", "New job"), 1);
  assert.equal(fixedId(LIFE_EVENT_TYPES, "life event type", "moved"), 18);
  assert.equal(fixedId(LIFE_EVENT_TYPES, "life event type", "first_kiss"), 43);
  assert.throws(() => fixedId(PET_CATEGORIES, "pet type", "dragon"), /no pet type "dragon". Choose one of: reptile, bird/);
});

test("life events: a date can be a year or a month", async () => {
  const { lifeEventDate } = await import("../dist/tools/people.js");
  assert.deepEqual(lifeEventDate("2019"), { happened_at: "2019-01-01", happened_at_month_unknown: true, happened_at_day_unknown: true });
  assert.deepEqual(lifeEventDate("2019-06"), { happened_at: "2019-06-01", happened_at_month_unknown: false, happened_at_day_unknown: true });
  assert.deepEqual(lifeEventDate("2019-06-15"), { happened_at: "2019-06-15", happened_at_month_unknown: false, happened_at_day_unknown: false });
});

test("contact_info adds a pet and a life event, activities take emotions", async () => {
  const sent = [];
  const monica = {
    async req(method, path, body) {
      sent.push({ method, path, body });
      return { data: { id: 7, ...body, contact: { id: 5, complete_name: "Elia Mitchell" } } };
    },
  };
  const ctx = { monica, resolve: { contact: async () => ({ id: 5, name: "Elia Mitchell" }), contacts: async () => [{ id: 5 }] } };
  const tool = (n) => TOOLS.find((t) => t.name === n);
  const run = (n, input) => tool(n).handler(ctx, tool(n).input.parse(input));
  await run("monica_contact_info", { action: "add", kind: "pet", contact: "Elia", type: "dog", name: "Daisy" });
  assert.deepEqual(sent.pop(), { method: "POST", path: "/pets", body: { contact_id: 5, pet_category_id: 4, name: "Daisy" } });
  await run("monica_contact_info", { action: "add", kind: "life_event", contact: "Elia", type: "moved", date: "2024-03", name: "Moved to Ottawa" });
  assert.deepEqual(sent.pop().body, {
    contact_id: 5, life_event_type_id: 18, name: "Moved to Ottawa", note: null, has_reminder: false,
    happened_at: "2024-03-01", happened_at_month_unknown: false, happened_at_day_unknown: true,
  });
  await assert.rejects(run("monica_contact_info", { action: "remove", kind: "pet", id: 7 }), /confirm: true/);
  await run("monica_activities", { action: "create", contacts: ["Elia"], summary: "Dinner", date: "2026-12-05", emotions: ["joy", "Relief"] });
  assert.deepEqual(sent.pop().body.emotions, [24, 48]);
  await assert.rejects(run("monica_activities", { action: "create", contacts: ["Elia"], summary: "x", emotions: ["meh"] }), /no emotion "meh"/);
});

function recorder(gets = {}, lists = {}) {
  const sent = [];
  const monica = {
    sent,
    async list(path) {
      return lists[path] ?? [];
    },
    async req(method, path, body) {
      sent.push({ method, path, body });
      if (method === "GET" && gets[path]) return { data: gets[path] };
      return { data: { id: 7, ...body, contact: { id: 5, complete_name: "Elia Mitchell" } } };
    },
  };
  const ids = { Elia: 5, Hamid: 6, Daisy: 8 };
  const ctx = {
    monica,
    resolve: {
      contact: async (n) => ({ id: ids[n] ?? n, name: String(n) }),
      contacts: async (ns) => ns.map((n) => ({ id: ids[n] ?? n })),
      relationshipType: async () => ({ id: 3 }),
      gender: async () => ({ id: 2 }),
      contactFieldType: async () => ({ id: 4 }),
      forgetContact() {},
    },
  };
  const run = (n, input) => { const t = TOOLS.find((x) => x.name === n); return t.handler(ctx, t.input.parse(input)); };
  return { sent, run };
}

test("gifts: the value goes in as amount, with who it's for and a photo", async () => {
  const { sent, run } = recorder({ "/gifts/7": { id: 7, contact: { id: 5 }, name: "Book", status: "idea", amount: 30, recipient: { id: 6 }, url: null, comment: null, date: null } });
  await run("monica_gifts_debts", { action: "create", kind: "gift", contact: "Elia", name: "Book", value: 30, for: "Hamid", photo: 9 });
  assert.deepEqual(sent[0].body, { contact_id: 5, name: "Book", status: "idea", amount: 30, url: null, comment: null, date: null, recipient_id: 6 });
  assert.deepEqual(sent[1], { method: "PUT", path: "/gifts/7/photo/9", body: undefined });
  sent.length = 0;
  await run("monica_gifts_debts", { action: "update", kind: "gift", id: 7, status: "offered" });
  assert.equal(sent[1].body.amount, 30, "the value is kept");
  assert.equal(sent[1].body.recipient_id, 6, "who it's for is kept");
});

test("gifts: who it's for is looked up among the contact's relatives first", async () => {
  const mila = { id: 21, first_name: "Mila", last_name: null, complete_name: "Mila" };
  const { sent, run } = recorder({}, { "/contacts/5/relationships": [{ id: 3, of_contact: mila }] });
  await run("monica_gifts_debts", { action: "create", kind: "gift", contact: "Elia", name: "Lego", for: "mila" });
  assert.equal(sent[0].body.recipient_id, 21, "a partial contact, found through the relationship");
  await run("monica_gifts_debts", { action: "create", kind: "gift", contact: "Elia", name: "Book", for: "Hamid" });
  assert.equal(sent[1].body.recipient_id, 6, "anyone else, by name");
});

test("contacts: the profile picture is set from a photo, or back to a default, without touching the profile", async () => {
  const { sent, run } = recorder({ "/contacts/5": { id: 5, first_name: "Elia" } });
  await run("monica_contacts", { action: "update", contact: "Elia", avatar: 9 });
  await run("monica_contacts", { action: "update", contact: "Elia", avatar: "gravatar" });
  const puts = sent.filter((x) => x.method === "PUT");
  assert.deepEqual(puts, [
    { method: "PUT", path: "/contacts/5/avatar", body: { source: "photo", photo_id: 9 } },
    { method: "PUT", path: "/contacts/5/avatar", body: { source: "gravatar" } },
  ]);
});

test("calls: who called and emotions", async () => {
  const { sent, run } = recorder({ "/calls/7": { id: 7, contact: { id: 5 }, called_at: "2026-12-01T00:00:00Z", content: "x", contact_called: true } });
  await run("monica_calls", { action: "create", contact: "Elia", who_called: "them", emotions: ["joy"] });
  assert.equal(sent[0].body.contact_called, true);
  assert.deepEqual(sent[0].body.emotions, [24]);
  sent.length = 0;
  await run("monica_calls", { action: "update", id: 7, content: "y" });
  assert.equal(sent[1].body.contact_called, true, "who called is kept");
  assert.equal(sent[1].body.emotions, undefined, "emotions left out are kept by Monica");
});

test("contacts: a known birthdate keeps its yearly reminder, and a food-only update leaves the profile alone", async () => {
  const cur = { id: 5, first_name: "Elia", information: { dates: { birthdate: { date: "1990-04-03T00:00:00Z", is_year_unknown: false } } } };
  const { sent, run } = recorder({ "/contacts/5": cur });
  await run("monica_contacts", { action: "update", contact: "Elia", food_preferences: "Vegan" });
  assert.ok(!sent.some((x) => x.method === "PUT" && x.path === "/contacts/5"), "no profile rewrite");
  assert.ok(sent.some((x) => x.method === "PUT" && x.path === "/contacts/5/food"));
  sent.length = 0;
  await run("monica_contacts", { action: "update", contact: "Elia", nickname: "E" });
  const put = sent.find((x) => x.method === "PUT" && x.path === "/contacts/5");
  assert.equal(put.body.birthdate_add_reminder, true);
  assert.equal(put.body.birthdate_year, 1990);
  sent.length = 0;
  await run("monica_contacts", { action: "update", contact: "Elia", birthday_reminder: false });
  assert.equal(sent.find((x) => x.method === "PUT").body.birthdate_add_reminder, false);
});

test("relationships: a new person is created as a partial contact first", async () => {
  const { sent, run } = recorder();
  await run("monica_relationships", { action: "add", contact: "Elia", type: "parent", new_person: { first_name: "Sara", birthdate: "2019-05-01" } });
  assert.equal(sent[0].path, "/contacts");
  assert.equal(sent[0].body.is_partial, true);
  assert.equal(sent[0].body.first_name, "Sara");
  assert.equal(sent[0].body.birthdate_year, 2019);
  assert.deepEqual(sent[1].body, { contact_is: 5, relationship_type_id: 3, of_contact: 7 });
  await assert.rejects(run("monica_relationships", { action: "add", contact: "Elia", type: "parent" }), /other .* or new_person/);
});

test("relationships read the way Monica shows them: contact_is's page lists of_contact as its type", async () => {
  const majid = { complete_name: "Majid" }, mojtaba = { complete_name: "Mojtaba" };
  const { run } = recorder({}, { "/contacts/5/relationships": [{ id: 3, contact_is: majid, relationship_type: { name: "parent" }, of_contact: mojtaba }] });
  const { relationships } = await run("monica_relationships", { action: "list", contact: "Elia" });
  assert.deepEqual(relationships, [{ id: 3, relationship: "Mojtaba is Majid's parent" }]);
});

test("dates: a moment is told in the server's timezone (TZ), a calendar date as Monica keeps it", async () => {
  const before = process.env.TZ;
  process.env.TZ = "America/Toronto";
  try {
    // 21:41 on 13 December in Toronto is 02:41 UTC on the 14th
    const at = "2026-12-14T02:41:54Z";
    assert.equal(localDay(at), "2026-12-13");
    assert.equal(localDay("2026-07-14T03:30:00Z"), "2026-07-13", "summer time");
    assert.equal(note({ id: 1, body: "x", created_at: at }).created, "2026-12-13");
    assert.equal(call({ id: 1, called_at: "2026-12-13T00:00:00Z" }).date, "2026-12-13", "a calendar date isn't moved");
    // an entry written through the API is dated when it was written...
    assert.equal(journalEntry({ id: 1, post: "x", date: "2026-12-14T02:41:54.000000Z", created_at: at }).date, "2026-12-13");
    // ...one written in Monica's web app keeps the day picked there
    assert.equal(journalEntry({ id: 2, post: "x", date: "2026-12-10T00:00:00.000000Z", created_at: at }).date, "2026-12-10");
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
  const { sent, run } = recorder();
  await run("monica_journal", { action: "create", post: "x" });
  assert.equal("date" in sent[0].body, false, "Monica can't date an entry, so none is sent");
});
