-- Page privée « Mon analyse d'actions » (#bourse). À lancer une fois dans Supabase > SQL Editor, après schema.sql.
-- Les résultats importés depuis le PC sont rangés ici. Seul un compte admin (table admins) peut les lire,
-- les ajouter ou les effacer : c'est Supabase qui le vérifie (RLS), pas l'affichage du site.
-- Aucun résultat n'est jamais mis dans le dépôt GitHub (public).

create table if not exists public.stock_imports (
  id bigint generated always as identity primary key,
  analysis_date date not null,
  files text[] not null default '{}',
  payload jsonb not null,
  created_at timestamptz not null default now(),
  constraint stock_imports_taille check (octet_length(payload::text) < 3000000)
);
alter table public.stock_imports enable row level security;
revoke all on public.stock_imports from anon, public;
grant select, insert, delete on public.stock_imports to authenticated;

drop policy if exists "analyse : lecture admin" on public.stock_imports;
create policy "analyse : lecture admin" on public.stock_imports for select to authenticated using ((select public.is_admin()));
drop policy if exists "analyse : ajout admin" on public.stock_imports;
create policy "analyse : ajout admin" on public.stock_imports for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "analyse : effacement admin" on public.stock_imports;
create policy "analyse : effacement admin" on public.stock_imports for delete to authenticated using ((select public.is_admin()));

-- Envoi automatique depuis l'analyse lancée dans le cloud Claude : la session n'a pas de compte, elle envoie une clé
-- secrète (rangée dans les réglages de l'environnement cloud, jamais dans un dépôt). Ici on ne garde que son empreinte
-- (sha256) : la lire ne permet pas de retrouver la clé. La fonction n'accepte qu'un ajout, jamais une lecture.
create table if not exists public.stock_import_keys (hash text primary key, note text, created_at timestamptz not null default now());
alter table public.stock_import_keys enable row level security; -- aucune règle : personne ne la lit depuis le site
revoke all on public.stock_import_keys from anon, authenticated, public;

create or replace function public.add_stock_import(p_key text, p_date date, p_files text[], p_payload jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare new_id bigint; k text;
begin
  -- La clé vient du paramètre, ou de l'en-tête x-dinexo-import ajouté par l'environnement cloud (secret réseau).
  k := coalesce(nullif(p_key, ''), current_setting('request.headers', true)::json ->> 'x-dinexo-import');
  if k is null or length(k) < 32 or not exists (
    select 1 from public.stock_import_keys s where s.hash = encode(sha256(convert_to(k, 'UTF8')), 'hex')
  ) then raise exception 'clé refusée'; end if;
  insert into public.stock_imports (analysis_date, files, payload) values (p_date, coalesce(p_files, '{}'), p_payload) returning id into new_id;
  return new_id;
end $$;
revoke all on function public.add_stock_import(text, date, text[], jsonb) from public;
grant execute on function public.add_stock_import(text, date, text[], jsonb) to anon, authenticated;

-- Pour brancher l'envoi automatique : lance les 3 lignes ci-dessous (sans les --). Supabase affiche une clé :
-- copie-la dans le secret réseau de l'environnement cloud (en-tête x-dinexo-import). Elle n'est montrée qu'une fois ;
-- seule son empreinte reste en base. Pour la changer : delete from public.stock_import_keys; puis relance.
-- with c as (select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') as cle)
-- insert into public.stock_import_keys (hash, note) select encode(sha256(convert_to(cle, 'UTF8')), 'hex'), 'analyse cloud' from c
-- returning (select cle from c);
