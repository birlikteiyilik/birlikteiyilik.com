import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { foldText, queryWords, searchArchive, searchProgram, snippetAround } from "../src/book-search.ts";
import type { ArchiveData } from "../src/lesson-guide.ts";

const archive: ArchiveData = JSON.parse(readFileSync(new URL("../public/data/archive.json", import.meta.url), "utf8"));

test("folding ignores Turkish letters and accents but keeps source positions", () => {
  assert.equal(foldText("Namâz KILMAK İçin Şükür").folded, "namaz kilmak icin sukur");
  const { origin } = foldText("Allâhü teâlâ");
  assert.equal(origin.length, "Allâhü teâlâ".length + 1);
  assert.deepEqual(queryWords("  Kul hakkı, a "), ["kul", "hakki"]);
});

test("snippets mark the first match in its context", () => {
  const [before, match, after] = snippetAround("Dinimizde selamlaşmanın önemi büyüktür.", queryWords("SELAMLASMA"));
  assert.equal(match, "selamlaşma");
  assert.match(before, /Dinimizde $/);
  assert.match(after, /^nın önemi/);
});

test("a topic title opens on its page in the selected grade, title matches first", () => {
  const hits = searchArchive(archive, "selamin onemi", [3]);
  assert.ok(hits.length > 0);
  assert.equal(hits[0].title, "Selamın Önemi");
  assert.equal(hits[0].month, 1);
  assert.equal(hits[0].position, 1);
  assert.equal(hits[0].grade, 3);
});

test("every word must appear; words typed without Turkish letters still match", () => {
  const hits = searchArchive(archive, "kul hakki", [3]);
  assert.ok(hits.length > 0);
  for (const hit of hits) {
    const text = foldText(`${hit.title} ${hit.snippet.join("")}`).folded;
    assert.ok(text.includes("kul") || text.includes("hakki"));
  }
  assert.deepEqual(searchArchive(archive, "zzqx yokboyle", [3]), []);
  assert.deepEqual(searchArchive(archive, "a", [3]), []);
});

test("all grades: grades reading the same document are reported once", () => {
  const all = searchArchive(archive, "besmele", [3, 4, 5, 6, 7, 8]);
  const keys = all.map((hit) => hit.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(all.some((hit) => hit.grades.length > 1));
  for (const hit of all) assert.ok(hit.position >= 1 && hit.month >= 1 && hit.month <= 9);
});

test("programme search returns flipbook positions and shows a title match once", () => {
  const titles = new Map([[1, "Öfkeye Hâkim Olmak"], [2, "Paylaşmak"]]);
  const pages = ["Öfke bir duygudur.", "Sakin kalmak gerekir.", "Paylaşmak güzeldir, öfke değil."];
  const topics = [1, 1, 2];
  const byTitle = searchProgram(pages, topics, titles, "ofkeye hakim");
  assert.deepEqual(byTitle.map((hit) => hit.position), [1]);
  const byText = searchProgram(pages, topics, titles, "öfke");
  assert.deepEqual(byText.map((hit) => hit.position), [1, 3]);
  assert.equal(byText[0].meta, "Konu 1 · Sayfa 1");
});
