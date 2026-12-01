/**
 * Provider adapters: ESCO (real recorded responses), NCO 2015 (real PDF word coordinates),
 * O*NET and Adzuna (schema-derived fixtures), and the shared HTTP failure handling.
 */
import { describe, expect, it } from "vitest";
import escoOcc from "../fixtures/intel/esco-occupation-data-analyst.json";
import escoSkill from "../fixtures/intel/esco-skill-sql.json";
import escoSearch from "../fixtures/intel/esco-search-page.json";
import ncoWords from "../fixtures/intel/nco-vol1-words-p59-60-83.json";
import onet from "../fixtures/intel/onet-v2.json";
import adz from "../fixtures/intel/adzuna-search.json";
import { EscoClient, normaliseEscoOccupation, normaliseEscoSearch, normaliseEscoSkill } from "@/lib/intel/providers/esco";
import { ProviderError, ProviderHttp } from "@/lib/intel/providers/http";
import { levelOf, parentOf, parseConcordance, WordPage } from "@/lib/intel/providers/nco";
import { normaliseOnetAbout, normaliseOnetDetail, normaliseOnetSearch, OnetClient } from "@/lib/intel/providers/onet";
import { AdzunaClient, parseSearchPage } from "@/lib/intel/providers/adzuna";
import { fromAdzuna } from "@/lib/intel/pipeline/sources";

type Json = Record<string, unknown>;
const res = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const noSleep = async () => {};

/** fetch stub that replays responses in order and records requests */
function stub(responses: (Response | Error)[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    const r = responses.shift();
    if (!r) throw new Error("no more stubbed responses");
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("ESCO normalisation (recorded live responses, v1.2.1)", () => {
  it("normalises an occupation with ISCO group and essential/optional skills", () => {
    const o = normaliseEscoOccupation(escoOcc.body as Json, "v1.2.1", "2026-11-30T07:24:08Z", escoOcc.url);
    expect(o.label).toBe("data analyst");
    expect(o.code).toBe("2511.3"); // v1.2.1 code; v1.0.9 used 2511.2, hence version pinning
    expect(o.uri).toBe("http://data.europa.eu/esco/occupation/d3edb8f8-3a06-47a0-8fb9-9b212c006aa2");
    expect(o.isco_groups).toEqual([expect.objectContaining({ code: "2511", title: "Systems analysts" })]);
    expect(o.essential_skills.length).toBe(36);
    expect(o.optional_skills.length).toBe(31);
    expect(o.essential_skills[0]).toHaveProperty("skillType");
    expect(o.alt_labels).toContain("data warehouse analyst");
    expect(o.version).toBe("v1.2.1");
  });
  it("normalises a skill with type and broader skill", () => {
    const s = normaliseEscoSkill(escoSkill.body as Json, "v1.2.1", "2026-11-30T07:24:08Z", escoSkill.url);
    expect(s.label).toBe("SQL");
    expect(s.skill_type).toBe("knowledge");
    expect(s.broader[0].title).toBe("query languages");
  });
  it("reads search totals and the next-page link", () => {
    const r = normaliseEscoSearch(escoSearch.body as Json);
    expect(r.total).toBeGreaterThan(0);
    expect(r.hasNext).toBe(true);
    expect(r.hits[0].uri).toMatch(/^http:\/\/data\.europa\.eu\/esco\/skill\//);
  });
  it("rejects a response without uri/preferredLabel", () => {
    expect(() => normaliseEscoOccupation({ title: "x" }, "v1.2.1", "", "")).toThrow(ProviderError);
  });
  it("pins selectedVersion and paginates search by page index until no next link", async () => {
    const p1 = { total: 3, _links: { next: { href: "x" } }, _embedded: { results: [{ uri: "u1", title: "a" }, { uri: "u2", title: "b" }] } };
    const p2 = { total: 3, _links: {}, _embedded: { results: [{ uri: "u3", title: "c" }] } };
    const s = stub([res(200, p1), res(200, p2)]);
    const c = new EscoClient(new ProviderHttp({ provider: "esco", fetchImpl: s.impl, sleep: noSleep, minIntervalMs: 0 }), "v1.2.1");
    const r = await c.search("sql", "skill", 10, 2);
    expect(r.hits.map((h) => h.uri)).toEqual(["u1", "u2", "u3"]);
    expect(s.calls.map((x) => new URL(x.url).searchParams.get("offset"))).toEqual(["0", "1"]);
    expect(s.calls.every((x) => new URL(x.url).searchParams.get("selectedVersion") === "v1.2.1")).toBe(true);
  });
});

describe("NCO 2015 extraction (real PDF word coordinates)", () => {
  const { records, warnings } = parseConcordance((ncoWords as unknown as { pages: WordPage[] }).pages, "NCO 2015 Vol I");
  const by = new Map(records.map((r) => [r.code, r]));
  it("rebuilds codes, titles, levels, NCO 2004 codes and page references", () => {
    expect(by.get("2512")).toMatchObject({ level: "family", title: "Software Developers", parent_code: "251" });
    expect(by.get("2512.0205")).toMatchObject({ level: "occupation", title: "Junior Software Developer", parent_code: "2512", nco2004_codes: [] });
    expect(by.get("2512.0100")).toMatchObject({ title: "Computer Programmer/Software Engineer", nco2004_codes: ["2132.10"] });
    expect(by.get("2512.0100")!.source).toMatchObject({ pdf_page: 83, printed_page: 71 });
    expect(by.get("2120.0300")).toMatchObject({ title: "Statistician", nco2004_codes: ["2122.10"] });
  });
  it("joins a title that wraps onto the next line and across a page break", () => {
    expect(by.get("2512.0301")!.title).toBe("Software Developer – Product Development and Delivery");
    expect(by.get("2120.9900")!.title).toBe("Mathematicians, Actuaries and Statisticians, Other");
  });
  it("records confidence and review status, and flags missing parents instead of dropping records", () => {
    expect(records.every((r) => r.review.status === "auto_extracted")).toBe(true);
    expect(by.get("2512.0205")!.extraction.confidence).toBe("high");
    // These three pages do not contain group 251: the family is kept, flagged, and downgraded.
    expect(by.get("2512")!.extraction.issues).toContain("parent 251 not found");
    expect(by.get("2512")!.extraction.confidence).toBe("medium");
    expect(warnings.length).toBe(0);
  });
  it("derives levels and parents from the code structure (NCO family = ISCO-08 unit group)", () => {
    expect(levelOf("2")).toBe("division");
    expect(levelOf("25")).toBe("sub_division");
    expect(levelOf("251")).toBe("group");
    expect(levelOf("2512")).toBe("family");
    expect(levelOf("2512.0205")).toBe("occupation");
    expect(parentOf("2512.0205")).toBe("2512");
    expect(parentOf("2")).toBeNull();
  });
});

describe("O*NET normalisation (schema-derived fixtures)", () => {
  it("normalises about, search, element details, tasks and technology skills", () => {
    expect(normaliseOnetAbout(onet.about as Json)).toEqual({ api_version: "2.0.0", database: "O*NET TEST.0 Database", taxonomy: "O*NET-SOC 2019" });
    const s = normaliseOnetSearch(onet.search_page_1 as Json);
    expect(s.hasNext).toBe(true);
    expect(s.items[0]).toEqual({ code: "00-0001.00", title: "Test Occupation A", bright_outlook: true });
    const el = normaliseOnetDetail("00-0001.00", "skills", onet.skills as Json);
    expect(el[1]).toMatchObject({ scheme: "onet_element", id: "T.1.b", importance: null });
    expect(normaliseOnetDetail("00-0001.00", "tasks", onet.tasks as Json)[0]).toMatchObject({ category: "Core", importance: 81 });
    const tech = normaliseOnetDetail("00-0001.00", "technology_skills", onet.technology_skills as Json);
    expect(tech.map((t) => (t as { example: string }).example)).toEqual(["Tool X", "Tool Y"]);
  });
  it("is unconfigured without a key and sends the key only as the X-API-Key header", async () => {
    await expect(new OnetClient(new ProviderHttp({ provider: "onet" }), undefined).about()).rejects.toMatchObject({ kind: "unconfigured" });
    const s = stub([res(200, onet.search_page_1), res(200, onet.search_page_2)]);
    const c = new OnetClient(new ProviderHttp({ provider: "onet", fetchImpl: s.impl, sleep: noSleep, minIntervalMs: 0 }), "test-key");
    const hits = await c.search("test", 10);
    expect(hits.map((h) => h.code)).toEqual(["00-0001.00", "00-0002.00", "00-0003.00"]);
    expect(s.calls[0].headers["X-API-Key"]).toBe("test-key");
    expect(s.calls[0].url).not.toContain("test-key");
    expect(s.calls[0].url.startsWith("https://api-v2.onetcenter.org/online/search")).toBe(true);
  });
  it("treats 422 as a non-retryable client error", async () => {
    const s = stub([res(422, onet.error_422)]);
    const c = new OnetClient(new ProviderHttp({ provider: "onet", fetchImpl: s.impl, sleep: noSleep, minIntervalMs: 0 }), "k");
    await expect(c.search("", 5)).rejects.toMatchObject({ kind: "client", status: 422 });
    expect(s.calls.length).toBe(1);
  });
});

describe("Adzuna (schema-derived fixtures)", () => {
  const page = (jobs: unknown[]) => ({ ...adz.page_template, results: jobs });
  it("parses valid jobs, counts invalid ones and maps predicted salaries and India locations", () => {
    const p = parseSearchPage(1, page(adz.jobs));
    expect(p.jobs.length).toBe(3);
    expect(p.invalid).toBe(1);
    const sp = fromAdzuna(p.jobs[0], "adzuna:test", "2026-11-30T00:00:00Z", "trial_evaluation");
    expect(sp).toMatchObject({ source: "adzuna", licence: "adzuna_trial_evaluation", text_completeness: "snippet", salary: { predicted: true, min: 400000 }, location_area: ["India", "Karnataka", "Bengaluru"] });
  });
  it("paginates until a short page and never puts credentials in the logged URL", async () => {
    const full = Array.from({ length: 2 }, (_, i) => ({ ...adz.jobs[0], id: `p1-${i}` }));
    const s = stub([res(200, { ...page(full), count: 3 }), res(200, page([{ ...adz.jobs[1] }]))]);
    const http = new ProviderHttp({ provider: "adzuna", fetchImpl: s.impl, sleep: noSleep, minIntervalMs: 0 });
    const c = new AdzunaClient(http, { id: "ID123", key: "KEY456" });
    const r = await c.searchAll("in", { what: "data" }, { perPage: 2, maxPages: 5 });
    expect(r.error).toBeNull();
    expect(r.pages.map((p) => p.page)).toEqual([1, 2]);
    expect(s.calls[0].url).toContain("/jobs/in/search/1");
    expect(s.calls[0].url).toContain("app_key=KEY456"); // sent on the wire...
    expect(http.log.every((l) => !l.url.includes("KEY456") && !l.url.includes("ID123"))).toBe(true); // ...never logged
  });
  it("keeps pages fetched before an outage (partial run, nothing erased)", async () => {
    const full = Array.from({ length: 2 }, (_, i) => ({ ...adz.jobs[0], id: `p1-${i}` }));
    const s = stub([res(200, page(full)), res(503, "down"), res(503, "down"), res(503, "down"), res(503, "down")]);
    const c = new AdzunaClient(new ProviderHttp({ provider: "adzuna", fetchImpl: s.impl, sleep: noSleep, minIntervalMs: 0, retries: 3 }), { id: "a", key: "b" });
    const r = await c.searchAll("in", {}, { perPage: 2, maxPages: 5 });
    expect(r.pages.length).toBe(1);
    expect(r.pages[0].jobs.length).toBe(2);
    expect(r.error).toMatchObject({ kind: "server" });
  });
  it("is unconfigured without credentials", async () => {
    const c = new AdzunaClient(new ProviderHttp({ provider: "adzuna" }), { id: undefined, key: undefined });
    expect(c.configured).toBe(false);
    await expect(c.searchPage("in", 1, {})).rejects.toMatchObject({ kind: "unconfigured" });
  });
});

describe("HTTP failure handling", () => {
  const http = (s: ReturnType<typeof stub>, retries = 3) => new ProviderHttp({ provider: "t", fetchImpl: s.impl, sleep: noSleep, minIntervalMs: 0, retries });
  it("retries server errors and 429s, then succeeds", async () => {
    const s = stub([res(500, "x"), res(429, "x"), res(200, { ok: 1 })]);
    await expect(http(s).getJson("https://x.test/a")).resolves.toEqual({ ok: 1 });
    expect(s.calls.length).toBe(3);
  });
  it("does not retry auth or client errors", async () => {
    const s = stub([res(401, "no")]);
    await expect(http(s).getJson("https://x.test/a")).rejects.toMatchObject({ kind: "auth" });
    expect(s.calls.length).toBe(1);
  });
  it("classifies network errors and timeouts, and gives up after the retry budget", async () => {
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    const s = stub([new Error("ECONNRESET"), abort, abort]);
    const h = http(s, 2);
    await expect(h.getJson("https://x.test/a")).rejects.toMatchObject({ kind: "timeout" });
    expect(s.calls.length).toBe(3);
    expect(h.log.at(-1)).toMatchObject({ ok: false, attempts: 3 });
  });
  it("rejects a non-JSON body as invalid_response", async () => {
    const s = stub([new Response("<html>", { status: 200 })]);
    await expect(http(s).getJson("https://x.test/a")).rejects.toMatchObject({ kind: "invalid_response" });
  });
});
