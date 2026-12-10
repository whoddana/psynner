-- Cole este script no Supabase: SQL Editor > New query > Run

create table if not exists public.agenda (
  id            int primary key check (id = 1),
  dados         jsonb       not null default '{}'::jsonb,
  versao        int         not null default 0,
  atualizado_em timestamptz not null default now()
);

-- Segurança: com RLS ligado e sem nenhuma policy, ninguém de fora lê a tabela.
-- Só o servidor (chave secreta / service_role) consegue acessar.
alter table public.agenda enable row level security;

-- Linha única que guarda todos os dados do app
insert into public.agenda (id, dados, versao)
values (1, '{}'::jsonb, 0)
on conflict (id) do nothing;
