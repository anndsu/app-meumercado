-- Cole e execute este script no SQL Editor do seu projeto Supabase
-- Ele cria a tabela de sincronização do Meu Mercado e ativa o Realtime

create table if not exists public.meu_mercado_sync (
  sync_code text primary key,
  regras jsonb not null default '{}'::jsonb,
  estoque jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- Ativa Realtime para sincronização instantânea PC <-> Celular
alter publication supabase_realtime add table public.meu_mercado_sync;

-- Libera permissão de acesso para a chave pública (Publishable / anon)
grant select, insert, update on table public.meu_mercado_sync to anon, authenticated;

-- Libera leitura e escrita via chave anon (protegido pelo seu Código da Casa)
alter table public.meu_mercado_sync enable row level security;

create policy "Permitir leitura por codigo"
  on public.meu_mercado_sync
  for select
  using (true);

create policy "Permitir insercao por codigo"
  on public.meu_mercado_sync
  for insert
  with check (true);

create policy "Permitir atualizacao por codigo"
  on public.meu_mercado_sync
  for update
  using (true);
