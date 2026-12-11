import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { SEARCH_LIMIT, type SearchHit } from "./book-search";

type Props<T extends SearchHit> = {
  label: string;
  placeholder: string;
  search: (query: string) => T[];
  onPick: (hit: T) => void;
  disabled?: boolean;
  /** Extra control shown in the results panel, e.g. a scope switch. */
  scope?: ReactNode;
  /** Changes when the searched material changes, so open results are recomputed. */
  version?: string;
};

/** A search box whose results open in a panel under it; picking one turns the book to that page. */
export function BookSearch<T extends SearchHit>({ label, placeholder, search, onPick, disabled, scope, version }: Props<T>) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<T[]>([]);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) { setHits([]); return; }
    // A short pause so typing stays smooth while the whole book is searched.
    const timer = window.setTimeout(() => { setHits(search(trimmed)); setActive(0); }, 120);
    return () => window.clearTimeout(timer);
  }, [query, search, version]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!boxRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const pick = (hit: T | undefined) => {
    if (!hit) return;
    setOpen(false);
    onPick(hit);
  };

  const shown = hits.slice(0, SEARCH_LIMIT);
  const showPanel = open && query.trim().length >= 2;

  return (
    <div className="book-search" ref={boxRef}>
      <label className="book-search-field">
        <span className="visually-hidden">{label}</span>
        <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        <input
          type="search" value={query} placeholder={placeholder} disabled={disabled} autoComplete="off" spellCheck={false}
          role="combobox" aria-expanded={showPanel} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={showPanel && shown[active] ? `${listId}-${active}` : undefined}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape") { if (open) setOpen(false); else setQuery(""); return; }
            if (!showPanel || !shown.length) return;
            if (event.key === "ArrowDown") { event.preventDefault(); setActive((value) => Math.min(shown.length - 1, value + 1)); }
            else if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); }
            else if (event.key === "Enter") { event.preventDefault(); pick(shown[active]); }
          }}
        />
      </label>
      {showPanel && (
        <div className="book-search-panel">
          <div className="book-search-head">
            <span role="status">{hits.length ? `${hits.length > SEARCH_LIMIT ? `${SEARCH_LIMIT}+` : hits.length} sonuç` : "Sonuç yok"}</span>
            {scope}
          </div>
          <ul id={listId} role="listbox" aria-label={`${label} sonuçları`}>
            {shown.map((hit, index) => (
              <li key={hit.key} id={`${listId}-${index}`} role="option" aria-selected={index === active}
                className={index === active ? "active" : ""} onPointerEnter={() => setActive(index)} onClick={() => pick(hit)}>
                <strong>{hit.title}</strong>
                <span className="book-search-meta">{hit.meta}</span>
                {hit.snippet[1] && <span className="book-search-snippet">{hit.snippet[0]}<mark>{hit.snippet[1]}</mark>{hit.snippet[2]}</span>}
              </li>
            ))}
          </ul>
          {!hits.length && <p className="book-search-empty">Başka bir kelime deneyin. Türkçe harfler olmadan da yazabilirsiniz.</p>}
        </div>
      )}
    </div>
  );
}
