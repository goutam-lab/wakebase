-- Optional. Review in a disposable project first. Never overwrite an existing table.
begin;
create table public.wakebase_probe (id smallint primary key check (id=1));
insert into public.wakebase_probe values (1);
alter table public.wakebase_probe enable row level security;
revoke all on public.wakebase_probe from public, anon, authenticated;
grant select (id) on public.wakebase_probe to anon;
create policy wakebase_read on public.wakebase_probe for select to anon using (id=1);
commit;
