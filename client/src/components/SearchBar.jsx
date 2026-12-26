import { useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";
import { useAuth } from "../context/auth.js";
import Segmented from "./Segmented.jsx";

const SCOPES = [
  { value: "board", label: "This board" },
  { value: "all", label: "All boards" },
];

// Search palette. With a boardId it can search that board or every board (a toggle picks which);
// without one it searches every board. `onSelect(item)` gets the whole result: item.board is set
// for results from the all-boards search.
export default function SearchBar({ boardId, defaultScope = "board", open, onClose, onSelect }) {
  const { token } = useAuth();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [keywordOnly, setKeywordOnly] = useState(false); // the server's model is still loading
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [chosenScope, setChosenScope] = useState(defaultScope);
  const inputRef = useRef(null);
  const latestRequest = useRef(0); // replies to older queries are ignored

  const scope = boardId ? chosenScope : "all";

  // Focus input automatically when opened
  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }
  }, [open]);

  // Debounced search query
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }

    const timer = setTimeout(async () => {
      const requestId = ++latestRequest.current;
      setLoading(true);
      try {
        const data =
          scope === "all" ? await api.searchAll(token, trimmed) : await api.searchBoard(token, boardId, trimmed);
        if (requestId !== latestRequest.current) return;
        setResults(data?.results || []);
        setKeywordOnly(data?.semantic === false);
        setSelectedIndex(0);
      } catch (err) {
        console.error("Search failed:", err);
      } finally {
        if (requestId === latestRequest.current) setLoading(false);
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      latestRequest.current += 1; // a reply still on its way is for an outdated query or scope
    };
  }, [query, boardId, token, open, scope]);

  function handleClose() {
    latestRequest.current += 1;
    setQuery("");
    setResults([]);
    setKeywordOnly(false);
    setLoading(false);
    onClose();
  }

  function changeScope(next) {
    setChosenScope(next);
    setResults([]);
    inputRef.current?.focus();
  }

  // Keyboard navigation within the modal
  function handleKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
      return;
    }
    if (e.target !== inputRef.current) return; // let the scope buttons handle their own keys
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (results.length > 0 ? (prev - 1 + results.length) % results.length : 0));
    } else if (e.key === "Enter" && results[selectedIndex]) {
      e.preventDefault();
      handleSelect(results[selectedIndex]);
    }
  }

  function handleSelect(item) {
    if (!item?.node) return;
    onSelect(item);
    handleClose();
  }

  function handleQueryChange(e) {
    const val = e.target.value;
    setQuery(val);
    if (!val.trim()) {
      latestRequest.current += 1;
      setResults([]);
      setLoading(false);
    }
  }

  if (!open) return null;

  const searchesAll = scope === "all";

  return (
    <div className="modal-overlay" onClick={handleClose} role="dialog" aria-modal="true">
      <div
        className="modal-card search-palette-card"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="search-input-wrapper">
          <span className="search-icon" aria-hidden="true">🔍</span>
          <input
            ref={inputRef}
            type="text"
            className="search-input"
            placeholder={`Search ${searchesAll ? "all your boards" : "this board"}... (Esc to close)`}
            value={query}
            onChange={handleQueryChange}
            aria-label={searchesAll ? "Search all boards" : "Search board"}
          />
          {loading && <span className="search-spinner" aria-label="Searching">⏳</span>}
        </div>

        {boardId && (
          <div className="search-scope">
            <Segmented options={SCOPES} value={scope} onChange={changeScope} label="Search in" />
          </div>
        )}

        {keywordOnly && query.trim() && (
          <p className="search-note" role="status">
            Showing keyword matches. Meaning-based matches will be available in a few seconds.
          </p>
        )}

        <div className="search-results-container">
          {query.trim() && !loading && results.length === 0 && (
            <div className="search-empty-state">
              No matching nodes found for &ldquo;{query}&rdquo;
            </div>
          )}

          {!query.trim() && (
            <div className="search-hint-state">
              Type keywords or semantic concepts to search {searchesAll ? "all your boards" : "this board"}
            </div>
          )}

          {results.length > 0 && (
            <ul className="search-results-list" role="listbox">
              {results.map((item, index) => {
                const node = item.node;
                const isSelected = index === selectedIndex;
                const snippet = node.text || node.notes || node.url || "";
                return (
                  <li
                    key={item.board ? `${item.board.id}:${node.id}` : node.id}
                    role="option"
                    aria-selected={isSelected}
                    className={`search-result-item ${isSelected ? "selected" : ""}`}
                    onClick={() => handleSelect(item)}
                    onMouseEnter={() => setSelectedIndex(index)}
                  >
                    <div className="search-result-header">
                      <span className="search-node-type-badge">{node.type}</span>
                      <strong className="search-result-title">
                        {node.title || (node.type === "video" ? "YouTube Video" : "Untitled")}
                      </strong>
                      {item.board && (
                        <span className="search-section-badge search-board-badge" title="Board">
                          {item.board.name}
                        </span>
                      )}
                      {node.section && (
                        <span className="search-section-badge">{node.section}</span>
                      )}
                    </div>

                    {snippet && (
                      <p className="search-result-snippet">
                        {snippet.length > 120 ? `${snippet.slice(0, 120)}...` : snippet}
                      </p>
                    )}

                    <div className="search-result-footer">
                      {item.matches?.semantic && (
                        <span className="search-match-tag tag-semantic">✨ Semantic Match</span>
                      )}
                      {item.matches?.lexical && (
                        <span className="search-match-tag tag-keyword">🔤 Exact Keyword</span>
                      )}
                      <span className="search-score">
                        Score: {(item.score * 100).toFixed(1)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
