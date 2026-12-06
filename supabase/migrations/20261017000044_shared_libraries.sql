-- Shared libraries while Syllabi is in testing (owner, 6 Dec: "share my books and documents with other users till we
-- are in testing"). An account listed here lends its books and saved answers, read-only, to every other account: they
-- are searched, solved from and opened like the reader's own; only the owner can change or delete them. Deleting the
-- row ends the sharing at once. Server only.

create table if not exists shared_libraries (
  owner_id uuid primary key references students(id) on delete cascade,
  shared_at timestamptz not null default now()
);
alter table shared_libraries enable row level security;
revoke all on shared_libraries from anon, authenticated;

-- The accounts whose books a search by this account covers: its own, then every shared library.
create or replace function library_owner_ids(p_owner_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select array[p_owner_id] || coalesce(array_agg(owner_id) filter (where owner_id <> p_owner_id), '{}')
    from shared_libraries
$$;
revoke execute on function library_owner_ids(uuid) from public, anon, authenticated;
grant execute on function library_owner_ids(uuid) to service_role;

-- The three book searches cover shared libraries too.

create or replace function match_owner_chunks (
  query_embedding vector(768),
  match_owner_id uuid,
  match_document_ids uuid[] default null,
  match_count int default 8
)
returns table (
  id uuid,
  document_id uuid,
  content text,
  section_label text,
  page_number int,
  source_type text,
  image_path text,
  similarity float
)
language plpgsql stable
set search_path = public
as $$
#variable_conflict use_column
declare
  passages bigint;
  indexed bigint;
  exact_limit bigint := coalesce(nullif(current_setting('syllabi.exact_search_limit', true), '')::bigint, 50000);
begin
  select count(*) into passages
    from chunks c
    join documents d on d.id = c.document_id and d.status = 'ready'
   where c.owner_id = any(library_owner_ids(match_owner_id))
     and (match_document_ids is null or c.document_id = any(match_document_ids));

  if passages > exact_limit then
    begin
      perform set_config('hnsw.iterative_scan', 'relaxed_order', true);
      perform set_config('hnsw.ef_search', '200', true);
    exception when others then
      null; -- pgvector before 0.8: no iterative scan
    end;
    select count(*) into indexed from (
      select 1
        from chunks c
        join documents d on d.id = c.document_id and d.status = 'ready'
       where c.owner_id = any(library_owner_ids(match_owner_id))
         and (match_document_ids is null or c.document_id = any(match_document_ids))
       order by c.embedding <=> query_embedding
       limit match_count
    ) found;
  end if;

  -- A small library, or an index search that came up short: the exact scan.
  if passages <= exact_limit or indexed < least(match_count, passages) then
    -- "+ 0" keeps the planner off the approximate index: an exact scan of this account's passages.
    return query
      select c.id, c.document_id, c.content, c.section_label, c.page_number, c.source_type, c.image_path,
             1 - (c.embedding <=> query_embedding)
        from chunks c
        join documents d on d.id = c.document_id and d.status = 'ready'
       where c.owner_id = any(library_owner_ids(match_owner_id))
         and (match_document_ids is null or c.document_id = any(match_document_ids))
       order by (c.embedding <=> query_embedding) + 0
       limit match_count;
    return;
  end if;

  -- relaxed_order can return matches slightly out of order: sort them again.
  return query
    select m.* from (
      select c.id, c.document_id, c.content, c.section_label, c.page_number, c.source_type, c.image_path,
             1 - (c.embedding <=> query_embedding) as similarity
        from chunks c
        join documents d on d.id = c.document_id and d.status = 'ready'
       where c.owner_id = any(library_owner_ids(match_owner_id))
         and (match_document_ids is null or c.document_id = any(match_document_ids))
       order by c.embedding <=> query_embedding
       limit match_count
    ) m
    order by m.similarity desc;
end $$;

revoke execute on function match_owner_chunks(vector, uuid, uuid[], integer) from public, anon, authenticated;
grant execute on function match_owner_chunks(vector, uuid, uuid[], integer) to service_role;

create or replace function match_owner_chunks_text (
  query_embedding vector(768),
  query_words text[],
  match_owner_id uuid,
  match_document_ids uuid[] default null,
  match_count int default 8
)
returns table (
  id uuid,
  document_id uuid,
  content text,
  section_label text,
  page_number int,
  source_type text,
  image_path text,
  similarity float
)
language plpgsql stable
set search_path = public
as $$
#variable_conflict use_column
declare
  wanted tsquery;
  word text;
  part tsquery;
begin
  foreach word in array coalesce(query_words, '{}') loop
    part := plainto_tsquery('simple', word);
    if numnode(part) > 0 then
      wanted := case when wanted is null then part else wanted || part end;
    end if;
  end loop;
  if wanted is null then
    return;
  end if;

  return query
    select c.id, c.document_id, c.content, c.section_label, c.page_number, c.source_type, c.image_path,
           1 - (c.embedding <=> query_embedding)
      from chunks c
      join documents d on d.id = c.document_id and d.status = 'ready'
     where c.owner_id = any(library_owner_ids(match_owner_id))
       and (match_document_ids is null or c.document_id = any(match_document_ids))
       and c.search_words @@ wanted
     order by ts_rank_cd(c.search_words, wanted) desc
     limit match_count;
end $$;

revoke execute on function match_owner_chunks_text(vector, text[], uuid, uuid[], integer) from public, anon, authenticated;
grant execute on function match_owner_chunks_text(vector, text[], uuid, uuid[], integer) to service_role;

create or replace function chunk_text_size(p_owner_id uuid, p_document_ids uuid[] default null)
returns table (chars bigint, chunks bigint)
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(char_length(content)), 0)::bigint, count(*)::bigint
    from chunks
   where owner_id = any(library_owner_ids(p_owner_id))
     and (p_document_ids is null or document_id = any(p_document_ids))
$$;
revoke execute on function chunk_text_size(uuid, uuid[]) from public, anon, authenticated;
grant execute on function chunk_text_size(uuid, uuid[]) to service_role;
