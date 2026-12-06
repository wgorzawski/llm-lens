// Stand-in for the API's SQLite FTS5 table `traces_fts(id, model, snippet)` with the
// default unicode61 tokenizer: text is split into lowercase, accent-free alphanumeric
// tokens, and the query `"<q>"*` is a phrase whose last token may be a prefix. A trace
// matches when the phrase occurs inside one column.

export interface SearchColumns {
  /** model and trace name, e.g. "claude-sonnet-4-6 support.reply" */
  model: string;
  /** extractMessageSnippet(messages) */
  snippet: string;
}

/** Strips accents: "Café" -> "Cafe" */
function stripDiacritics(text: string): string {
  // Unicode combining marks: matches the accent of a decomposed "é", rejects "e"
  // https://regex101.com/?regex=%5Cp%7BM%7D&flags=gu&testString=e%CC%81
  return text.normalize("NFKD").replace(/\p{M}/gu, "");
}

export function tokenize(text: string): string[] {
  // runs of letters/digits: matches "gpt", "4o", "mini" in "gpt-4o mini!", rejects "-!"
  // https://regex101.com/?regex=%5B%5Cp%7BL%7D%5Cp%7BN%7D%5D%2B&flags=gu&testString=gpt-4o%20mini!
  return stripDiacritics(text.toLowerCase()).match(/[\p{L}\p{N}]+/gu) ?? [];
}

function phraseAt(tokens: string[], phrase: string[], start: number): boolean {
  const last = phrase.length - 1;
  return phrase.every((word, i) => {
    const token = tokens[start + i];
    if (token === undefined) return false;
    return i === last ? token.startsWith(word) : token === word;
  });
}

function containsPhrase(text: string, phrase: string[]): boolean {
  const tokens = tokenize(text);
  return tokens.some((_, start) => phraseAt(tokens, phrase, start));
}

/** A matcher for the search box query `q`, or null when the query has no searchable token */
export function phraseMatcher(q: string): ((columns: SearchColumns) => boolean) | null {
  const phrase = tokenize(q);
  if (!phrase.length) return null;
  return (columns) => containsPhrase(columns.model, phrase) || containsPhrase(columns.snippet, phrase);
}
