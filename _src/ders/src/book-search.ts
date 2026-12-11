import { bandForGrade, type ArchiveData, type ArchiveDocument } from "./lesson-guide.ts";
import { readableArchivePages } from "./archive-pages.ts";
import { pageHeading } from "./archive-weeks.ts";

/** One search result: where it is, what topic it belongs to and the matching words in context. */
export type SearchHit = { key: string; title: string; meta: string; snippet: [string, string, string]; score: number };
export type ArchiveHit = SearchHit & { grade: number; grades: number[]; month: number; position: number };
export type ProgramHit = SearchHit & { position: number };

export const SEARCH_LIMIT = 60;

/** Turkish- and accent-insensitive form of one character: "İ"→"i", "ı"→"i", "â"→"a", "ş"→"s". */
function foldChar(char: string) {
  return char.toLocaleLowerCase("tr-TR").normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i");
}

/** Folds text and keeps, for every folded character, the index of the source character it came from. */
export function foldText(text: string) {
  let folded = "";
  const origin: number[] = [];
  let index = 0;
  for (const char of text) {
    const part = foldChar(char);
    for (let i = 0; i < part.length; i++) origin.push(index);
    folded += part;
    index += char.length;
  }
  origin.push(index);
  return { folded, origin };
}

/** Search words of at least two letters, folded. */
export function queryWords(query: string) {
  return foldText(query).folded.split(/[\s,.;:!?'"()]+/).filter((word) => word.length >= 2);
}

export function matchesAll(folded: string, words: string[]) {
  return words.length > 0 && words.every((word) => folded.includes(word));
}

/** About `radius` characters on each side of the first match, cut at word boundaries. */
export function snippetAround(text: string, words: string[], radius = 70): [string, string, string] {
  const flat = text.replace(/\s+/g, " ").trim();
  const { folded, origin } = foldText(flat);
  let at = -1, word = "";
  for (const candidate of words) {
    const found = folded.indexOf(candidate);
    if (found >= 0 && (at < 0 || found < at)) { at = found; word = candidate; }
  }
  if (at < 0) return [flat.slice(0, radius * 2), "", ""];
  const start = origin[at], end = origin[at + word.length];
  let from = Math.max(0, start - radius), to = Math.min(flat.length, end + radius);
  if (from > 0) { const space = flat.indexOf(" ", from); from = space >= 0 && space < start ? space + 1 : from; }
  if (to < flat.length) { const space = flat.lastIndexOf(" ", to); to = space > end ? space : to; }
  return [(from > 0 ? "…" : "") + flat.slice(from, start), flat.slice(start, end), flat.slice(end, to) + (to < flat.length ? "…" : "")];
}

/** The content document a grade reads in a month (grades share sources by band; extended months use 7–8). */
export function archiveSource(archive: ArchiveData, grade: number, month: number): ArchiveDocument | null {
  const band = bandForGrade(grade);
  const plan = archive.plans[band]?.[String(month)];
  const sourceBand = plan?.isExtended ? "7-8" : band;
  return archive.documents.find((item) => item.kind === "content" && item.month === month && item.band === sourceBand) || null;
}

function gradeLabel(grades: number[]) {
  return grades.length > 1 ? `${grades[0]}–${grades[grades.length - 1]}. Sınıf` : `${grades[0]}. Sınıf`;
}

/**
 * Searches the Temel Dini Bilgiler archive for the given grades, every month. Positions are
 * flipbook pages (readable pages only). Grades that read the same document in a month are
 * reported once, with their range in the label; the first grade is the one to open.
 */
export function searchArchive(archive: ArchiveData, query: string, grades: number[]): ArchiveHit[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const hits: ArchiveHit[] = [];
  for (let month = 1; month <= 9; month++) {
    const byDocument = new Map<string, { document: ArchiveDocument; grades: number[] }>();
    for (const grade of grades) {
      const document = archiveSource(archive, grade, month);
      if (!document) continue;
      const entry = byDocument.get(document.id) || { document, grades: [] };
      entry.grades.push(grade);
      byDocument.set(document.id, entry);
    }
    for (const { document, grades: readers } of byDocument.values()) {
      let topic = "";
      readableArchivePages(document.pages).forEach((page, index) => {
        topic = pageHeading(page.text) || topic;
        const text = `${topic}\n${page.text}`;
        if (!matchesAll(foldText(text).folded, words)) return;
        const titleHit = matchesAll(foldText(topic).folded, words);
        hits.push({
          key: `${document.id}-${index + 1}`, grade: readers[0], grades: readers, month, position: index + 1,
          title: topic || `${month}. Ay`, meta: `${gradeLabel(readers)} · ${month}. Ay · Sayfa ${index + 1}`,
          snippet: snippetAround(page.text, words), score: titleHit ? 2 : 1,
        });
      });
    }
  }
  return rank(hits);
}

/** Searches the programme's laid-out pages (their visible text), so positions match the flipbook on this screen. */
export function searchProgram(pageTexts: string[], pageTopics: number[], titles: Map<number, string>, query: string): ProgramHit[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const hits: ProgramHit[] = [];
  pageTexts.forEach((text, index) => {
    const number = pageTopics[index];
    const title = titles.get(number) || "";
    if (!matchesAll(foldText(`${title}\n${text}`).folded, words)) return;
    const titleHit = matchesAll(foldText(title).folded, words);
    // A title match is shown once, at the topic's first page.
    if (titleHit && index > 0 && pageTopics[index - 1] === number && !matchesAll(foldText(text).folded, words)) return;
    hits.push({
      key: `p-${index + 1}`, position: index + 1, title: title || `Konu ${number}`,
      meta: `Konu ${number} · Sayfa ${index + 1}`, snippet: snippetAround(text, words), score: titleHit ? 2 : 1,
    });
  });
  return rank(hits);
}

function rank<T extends SearchHit>(hits: T[]) {
  // Stable sort: title matches first, then book order.
  return hits.map((hit, order) => ({ hit, order })).sort((a, b) => b.hit.score - a.hit.score || a.order - b.order).map(({ hit }) => hit);
}
