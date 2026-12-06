-- Shared libraries while in testing (shared_libraries, library_owner_ids): a shared account's books are searched
-- by every account; nothing else changes, and removing the row ends it. Uses the accounts and books seeded by
-- 20_search.test.sql and 30_word_search.test.sql. Prints one line per check.

create temp table results (name text, ok boolean, detail text);

create function pg_temp.towards(angle float) returns vector language sql as $$
  select (array[cos(angle), sin(angle)]::real[] || array_fill(0::real, array[766]))::vector
$$;

-- Before sharing: only the account's own books.
insert into results
select 'not shared: only the account itself', library_owner_ids('00000000-0000-0000-0000-0000000000e1') = array['00000000-0000-0000-0000-0000000000e1']::uuid[], library_owner_ids('00000000-0000-0000-0000-0000000000e1')::text;
insert into results
select 'not shared: someone else''s book is not found by words', count(*) = 0, string_agg(content, ' | ')
from match_owner_chunks_text(pg_temp.towards(0), array['someone'], '00000000-0000-0000-0000-0000000000e1', null, 8);

create temp table size_before as select * from chunk_text_size('00000000-0000-0000-0000-0000000000e1', null);

-- Share e2's library.
insert into shared_libraries (owner_id) values ('00000000-0000-0000-0000-0000000000e2');

insert into results
select 'shared: own account first, then the shared one', library_owner_ids('00000000-0000-0000-0000-0000000000e1') = array['00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e2']::uuid[], library_owner_ids('00000000-0000-0000-0000-0000000000e1')::text;
insert into results
select 'the sharing account itself is listed once', library_owner_ids('00000000-0000-0000-0000-0000000000e2') = array['00000000-0000-0000-0000-0000000000e2']::uuid[], library_owner_ids('00000000-0000-0000-0000-0000000000e2')::text;
insert into results
select 'shared: its book is found by words', count(*) = 1, string_agg(content, ' | ')
from match_owner_chunks_text(pg_temp.towards(0), array['someone'], '00000000-0000-0000-0000-0000000000e1', null, 8);
insert into results
select 'shared: its book is found by meaning', count(*) > 0, null
from match_owner_chunks(pg_temp.towards(0), '00000000-0000-0000-0000-0000000000e1', array['00000000-0000-0000-0000-0000000000f3']::uuid[], 8);
insert into results
select 'shared: its text counts towards the size', a.chars > b.chars, a.chars || ' vs ' || b.chars
from chunk_text_size('00000000-0000-0000-0000-0000000000e1', null) a, size_before b;
insert into results
select 'a book still being read stays out', count(*) = 0, string_agg(content, ' | ')
from match_owner_chunks_text(pg_temp.towards(0), array['being'], '00000000-0000-0000-0000-0000000000e2', null, 8);

-- Ending the sharing.
delete from shared_libraries where owner_id = '00000000-0000-0000-0000-0000000000e2';
insert into results
select 'unshared: the book is gone from the search again', count(*) = 0, string_agg(content, ' | ')
from match_owner_chunks_text(pg_temp.towards(0), array['someone'], '00000000-0000-0000-0000-0000000000e1', null, 8);

-- Only the server can see or change the list.
insert into results
select 'signed-in users and visitors can''t read the list', not has_table_privilege('authenticated', 'shared_libraries', 'select') and not has_table_privilege('anon', 'shared_libraries', 'select'), null;
insert into results
select 'signed-in users can''t call library_owner_ids', not has_function_privilege('authenticated', 'library_owner_ids(uuid)', 'execute'), null;

select case when ok then 'PASS' else 'FAIL' end || '  ' || name || case when ok then '' else '  (' || detail || ')' end
from results;
select format('%s passed, %s failed', count(*) filter (where ok), count(*) filter (where not ok)) as summary from results;
