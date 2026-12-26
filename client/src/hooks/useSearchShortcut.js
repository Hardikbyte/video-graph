import { useEffect, useRef } from "react";

const TYPING_TAGS = ["INPUT", "TEXTAREA", "SELECT"];

// Opens search on "/" or Ctrl/Cmd+K, unless the person is typing somewhere.
export function useSearchShortcut(onOpen) {
  const callback = useRef(onOpen);
  useEffect(() => {
    callback.current = onOpen;
  }, [onOpen]);

  useEffect(() => {
    function handleKeyDown(e) {
      const isShortcut = e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k");
      if (!isShortcut) return;
      const active = document.activeElement;
      if (active && (TYPING_TAGS.includes(active.tagName) || active.isContentEditable)) return;
      e.preventDefault();
      callback.current?.();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
