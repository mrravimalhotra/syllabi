"use client";

import { useEffect, useState } from "react";

const KEY = "syllabi:ask-question";

/**
 * The question box's text, kept for this tab while the page is reloaded (a phone closes pages in the background:
 * owner, 13 Dec, what was added to a question was lost). A question passed in the address (Homework's "Get help")
 * wins; the kept text comes back only on the same tool's screen.
 */
export function useKeptPrompt(tool: string, fromAddress: string | null) {
  const [prompt, setPrompt] = useState(() => (fromAddress ?? "").slice(0, 2000));
  useEffect(() => {
    if (fromAddress) return;
    try {
      const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { tool?: string; text?: string } | null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restored after the first render, so the server's page and the browser's match
      if (kept?.tool === tool && typeof kept.text === "string" && kept.text) setPrompt(kept.text);
    } catch {
      // Private browsing or unreadable: start empty.
    }
    // Only when the page opens: later the box is the person's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ tool, text: prompt }));
    } catch {
      // Not kept: nothing else changes.
    }
  }, [tool, prompt]);
  return [prompt, setPrompt] as const;
}
