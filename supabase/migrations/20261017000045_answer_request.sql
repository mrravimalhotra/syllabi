-- How a saved answer was asked (the question, any attached file's text, the books and the language), so
-- "Solve again" on a saved answer can ask the same afresh (owner, 13 Dec). Null for answers made from photos
-- (they are not kept) and for answers saved before this. A combined "Solve all" answer keeps
-- {"solveAll": true, "documentIds": [...], "language": "..."}. Server only, like the rest of the row.
alter table generated_documents add column if not exists request jsonb;
