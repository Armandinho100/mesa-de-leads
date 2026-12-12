-- ============================================================================
-- 1. BACKFILL DE IDENTIDADE E UNICIDADE DE CNJ
-- ============================================================================
update public.usuarios u
set auth_user_id = a.id
from auth.users a
where u.auth_user_id is null
  and lower(u.email) = lower(a.email)
  and a.email_confirmed_at is not null;

create unique index if not exists ux_processos_numero_cnj
  on public.processos (numero_cnj);

create index if not exists idx_leads_consultor_id
  on public.leads (consultor_id);

create index if not exists idx_leads_pessoa_id
  on public.leads (pessoa_id);

create index if not exists idx_interacoes_lead_id
  on public.interacoes (lead_id);

create index if not exists idx_auditoria_created_at
  on public.auditoria (created_at desc);


-- ============================================================================
-- 2. FUNÇÕES AUXILIARES DE SEGURANÇA (SECURITY DEFINER + search_path FIXO)
-- ============================================================================
create or replace function public.fn_operador_atual()
returns table (
  usuario_id uuid,
  perfil public.user_role,
  ativo boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select u.id, u.perfil, u.ativo
  from public.usuarios u
  where u.auth_user_id = auth.uid()
    and u.ativo is true
  limit 1;
$$;

create or replace function public.fn_meu_usuario_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select usuario_id from public.fn_operador_atual();
$$;

create or replace function public.fn_meu_perfil()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select perfil from public.fn_operador_atual();
$$;

create or replace function public.fn_eh_gestao()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select perfil = 'gestao' from public.fn_operador_atual()), false);
$$;

create or replace function public.fn_eh_dpo()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select perfil = 'dpo' from public.fn_operador_atual()), false);
$$;

create or replace function public.fn_tem_visao_ampla()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select perfil in ('gestao', 'dpo') from public.fn_operador_atual()), false);
$$;

revoke all on function public.fn_operador_atual() from public;
revoke all on function public.fn_meu_usuario_id() from public;
revoke all on function public.fn_meu_perfil() from public;
revoke all on function public.fn_eh_gestao() from public;
revoke all on function public.fn_eh_dpo() from public;
revoke all on function public.fn_tem_visao_ampla() from public;

grant execute on function public.fn_operador_atual() to authenticated;
grant execute on function public.fn_meu_usuario_id() to authenticated;
grant execute on function public.fn_meu_perfil() to authenticated;
grant execute on function public.fn_eh_gestao() to authenticated;
grant execute on function public.fn_eh_dpo() to authenticated;
grant execute on function public.fn_tem_visao_ampla() to authenticated;


-- ============================================================================
-- 3. TRIGGERS LGPD BLINDADOS (FOR SHARE + SECURITY DEFINER + search_path)
-- ============================================================================

-- 3.1. Pessoa: carimba nao_contatar_em e impede desbloqueio indevido
create or replace function public.fn_validar_pessoa_lgpd()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil public.user_role;
begin
  v_perfil := public.fn_meu_perfil();

  if tg_op = 'UPDATE' then
    -- Impede reverter nao_contatar de true para false sem perfil dpo/gestao e sem motivo
    if old.nao_contatar is true and new.nao_contatar is false then
      if v_perfil not in ('dpo', 'gestao') then
        raise exception 'Operação bloqueada pela LGPD: apenas DPO ou Gestão pode remover bloqueio de titular.'
          using errcode = 'P0001';
      end if;

      if coalesce(btrim(new.nao_contatar_motivo), '') = '' then
        raise exception 'Informe uma justificativa em nao_contatar_motivo para desbloquear o titular.'
          using errcode = 'P0001';
      end if;

      new.nao_contatar_em := null;
    end if;
  end if;

  if new.nao_contatar is true then
    if new.nao_contatar_em is null then
      new.nao_contatar_em := now();
    end if;
  else
    new.nao_contatar_em := null;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validar_pessoa_lgpd on public.pessoas;
create trigger trg_validar_pessoa_lgpd
before insert or update on public.pessoas
for each row
execute function public.fn_validar_pessoa_lgpd();


-- 3.2. Cascata automática de bloqueio LGPD para os leads do titular
create or replace function public.fn_cascata_bloqueio_pessoa_lgpd()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.nao_contatar is true and coalesce(old.nao_contatar, false) is false then
    update public.leads
    set etapa = 'nao_contatar'::public.funil_etapa,
        motivo_perda_id = null
    where pessoa_id = new.id;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_cascata_bloqueio_pessoa_lgpd on public.pessoas;
create trigger trg_cascata_bloqueio_pessoa_lgpd
after update of nao_contatar on public.pessoas
for each row
execute function public.fn_cascata_bloqueio_pessoa_lgpd();


-- 3.3. Leads: trava titular com nao_contatar e exige motivo quando etapa = 'perdido'
create or replace function public.fn_validar_lead_lgpd()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pessoa_id uuid;
  v_nao_contatar boolean;
begin
  v_pessoa_id := coalesce(new.pessoa_id, old.pessoa_id);

  if v_pessoa_id is not null then
    select coalesce(p.nao_contatar, false)
    into v_nao_contatar
    from public.pessoas p
    where p.id = v_pessoa_id
    for share;
  else
    v_nao_contatar := false;
  end if;

  if v_nao_contatar is true then
    if tg_op = 'UPDATE' and new.etapa is distinct from 'nao_contatar'::public.funil_etapa then
      raise exception 'Operação bloqueada pela LGPD: titular com restrição Não Contatar não pode avançar no funil.'
        using errcode = 'P0001';
    end if;

    new.etapa := 'nao_contatar'::public.funil_etapa;
    new.motivo_perda_id := null;
  end if;

  if new.etapa = 'perdido'::public.funil_etapa
     and new.motivo_perda_id is null
     and coalesce(btrim(new.motivo_perda_livre), '') = '' then
    raise exception 'Lead marcado como Perdido exige motivo_perda_id ou motivo_perda_livre.'
      using errcode = 'P0001';
  end if;

  if new.etapa <> 'perdido'::public.funil_etapa then
    new.motivo_perda_id := null;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validar_lead_lgpd on public.leads;
create trigger trg_validar_lead_lgpd
before insert or update on public.leads
for each row
execute function public.fn_validar_lead_lgpd();


-- 3.4. Interações: bloqueia contato quando lead/titular está em nao_contatar
create or replace function public.fn_bloquear_interacao_lgpd()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_etapa text;
  v_nao_contatar boolean;
begin
  select
    l.etapa::text,
    coalesce(p.nao_contatar, false)
  into
    v_etapa,
    v_nao_contatar
  from public.leads l
  left join public.pessoas p on p.id = l.pessoa_id
  where l.id = new.lead_id
  for share;

  if not found then
    raise exception 'Lead % não encontrado.', new.lead_id
      using errcode = 'P0001';
  end if;

  if v_nao_contatar is true or v_etapa = 'nao_contatar' then
    raise exception 'Operação bloqueada pela LGPD: titular marcado como Não Contatar.'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_bloquear_interacao_lgpd on public.interacoes;
create trigger trg_bloquear_interacao_lgpd
before insert on public.interacoes
for each row
execute function public.fn_bloquear_interacao_lgpd();


-- ============================================================================
-- 4. AUDITORIA AUTOMÁTICA NO BANCO (SEM REPLICAR CPF/CNPJ)
-- ============================================================================
create or replace function public.fn_auditar_bloqueio_lgpd()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario_id uuid;
  v_acao text;
begin
  if new.nao_contatar is distinct from old.nao_contatar then
    v_usuario_id := public.fn_meu_usuario_id();
    v_acao := case
      when new.nao_contatar is true then 'LGPD_BLOQUEIO_TITULAR'
      else 'LGPD_DESBLOQUEIO_TITULAR'
    end;

    insert into public.auditoria (
      usuario_id,
      acao,
      entidade,
      entidade_id,
      detalhes
    )
    values (
      v_usuario_id,
      v_acao,
      'pessoas',
      new.id::text,
      jsonb_build_object(
        'pessoa_id', new.id,
        'tipo_pessoa', new.tipo,
        'nao_contatar_anterior', old.nao_contatar,
        'nao_contatar_atual', new.nao_contatar,
        'motivo_informado', coalesce(new.nao_contatar_motivo, '') <> ''
      )
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_auditar_bloqueio_lgpd on public.pessoas;
create trigger trg_auditar_bloqueio_lgpd
after update of nao_contatar on public.pessoas
for each row
execute function public.fn_auditar_bloqueio_lgpd();

create or replace function public.fn_auditar_etapa_lead()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.etapa is distinct from old.etapa then
    insert into public.auditoria (
      usuario_id,
      acao,
      entidade,
      entidade_id,
      detalhes
    )
    values (
      public.fn_meu_usuario_id(),
      'LEAD_MUDANCA_ETAPA',
      'leads',
      new.id::text,
      jsonb_build_object(
        'lead_id', new.id,
        'etapa_anterior', old.etapa,
        'etapa_nova', new.etapa,
        'consultor_id', new.consultor_id
      )
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_auditar_etapa_lead on public.leads;
create trigger trg_auditar_etapa_lead
after update of etapa on public.leads
for each row
execute function public.fn_auditar_etapa_lead();


-- ============================================================================
-- 5. ROW LEVEL SECURITY (RLS) POR PERFIL E CONSULTOR
-- ============================================================================
alter table public.usuarios enable row level security;
alter table public.leads enable row level security;
alter table public.pessoas enable row level security;
alter table public.processos enable row level security;
alter table public.partes enable row level security;
alter table public.contatos enable row level security;
alter table public.interacoes enable row level security;
alter table public.importacoes enable row level security;
alter table public.motivos_perda enable row level security;
alter table public.auditoria enable row level security;

-- 5.1. usuarios
drop policy if exists usuarios_select on public.usuarios;
create policy usuarios_select on public.usuarios
for select to authenticated
using (
  auth_user_id = auth.uid()
  or public.fn_tem_visao_ampla()
);

drop policy if exists usuarios_update_gestao on public.usuarios;
create policy usuarios_update_gestao on public.usuarios
for update to authenticated
using (public.fn_eh_gestao())
with check (public.fn_eh_gestao());

-- 5.2. leads
drop policy if exists leads_select on public.leads;
create policy leads_select on public.leads
for select to authenticated
using (
  public.fn_tem_visao_ampla()
  or consultor_id = public.fn_meu_usuario_id()
);

drop policy if exists leads_insert on public.leads;
create policy leads_insert on public.leads
for insert to authenticated
with check (
  public.fn_eh_gestao()
);

drop policy if exists leads_update on public.leads;
create policy leads_update on public.leads
for update to authenticated
using (
  public.fn_eh_gestao()
  or (
    public.fn_meu_perfil() = 'consultor'::public.user_role
    and consultor_id = public.fn_meu_usuario_id()
  )
)
with check (
  public.fn_eh_gestao()
  or (
    public.fn_meu_perfil() = 'consultor'::public.user_role
    and consultor_id = public.fn_meu_usuario_id()
  )
);

-- 5.3. pessoas
drop policy if exists pessoas_select on public.pessoas;
create policy pessoas_select on public.pessoas
for select to authenticated
using (
  public.fn_tem_visao_ampla()
  or exists (
    select 1
    from public.leads l
    where l.pessoa_id = pessoas.id
      and l.consultor_id = public.fn_meu_usuario_id()
  )
);

drop policy if exists pessoas_insert on public.pessoas;
create policy pessoas_insert on public.pessoas
for insert to authenticated
with check (
  public.fn_eh_gestao()
);

drop policy if exists pessoas_update on public.pessoas;
create policy pessoas_update on public.pessoas
for update to authenticated
using (
  public.fn_tem_visao_ampla()
  or exists (
    select 1
    from public.leads l
    where l.pessoa_id = pessoas.id
      and l.consultor_id = public.fn_meu_usuario_id()
  )
)
with check (
  public.fn_tem_visao_ampla()
  or exists (
    select 1
    from public.leads l
    where l.pessoa_id = pessoas.id
      and l.consultor_id = public.fn_meu_usuario_id()
  )
);

-- 5.4. processos
drop policy if exists processos_select on public.processos;
create policy processos_select on public.processos
for select to authenticated
using (
  public.fn_tem_visao_ampla()
  or exists (
    select 1
    from public.leads l
    where l.processo_id = processos.id
      and l.consultor_id = public.fn_meu_usuario_id()
  )
);

drop policy if exists processos_insert on public.processos;
create policy processos_insert on public.processos
for insert to authenticated
with check (
  public.fn_eh_gestao()
);

drop policy if exists processos_update on public.processos;
create policy processos_update on public.processos
for update to authenticated
using (public.fn_eh_gestao())
with check (public.fn_eh_gestao());

-- 5.5. partes
drop policy if exists partes_select on public.partes;
create policy partes_select on public.partes
for select to authenticated
using (
  public.fn_tem_visao_ampla()
  or exists (
    select 1
    from public.leads l
    where l.processo_id = partes.processo_id
      and l.consultor_id = public.fn_meu_usuario_id()
  )
);

drop policy if exists partes_insert on public.partes;
create policy partes_insert on public.partes
for insert to authenticated
with check (public.fn_eh_gestao());

-- 5.6. contatos
drop policy if exists contatos_select on public.contatos;
create policy contatos_select on public.contatos
for select to authenticated
using (
  public.fn_tem_visao_ampla()
  or exists (
    select 1
    from public.leads l
    where l.pessoa_id = contatos.pessoa_id
      and l.consultor_id = public.fn_meu_usuario_id()
  )
);

drop policy if exists contatos_insert on public.contatos;
create policy contatos_insert on public.contatos
for insert to authenticated
with check (
  registrado_por = public.fn_meu_usuario_id()
  and (
    public.fn_eh_gestao()
    or exists (
      select 1
      from public.leads l
      where l.pessoa_id = contatos.pessoa_id
        and l.consultor_id = public.fn_meu_usuario_id()
    )
  )
);

-- 5.7. interacoes
drop policy if exists interacoes_select on public.interacoes;
create policy interacoes_select on public.interacoes
for select to authenticated
using (
  public.fn_tem_visao_ampla()
  or exists (
    select 1
    from public.leads l
    where l.id = interacoes.lead_id
      and l.consultor_id = public.fn_meu_usuario_id()
  )
);

drop policy if exists interacoes_insert on public.interacoes;
create policy interacoes_insert on public.interacoes
for insert to authenticated
with check (
  autor_id = public.fn_meu_usuario_id()
  and exists (
    select 1
    from public.leads l
    where l.id = interacoes.lead_id
      and (
        public.fn_eh_gestao()
        or l.consultor_id = public.fn_meu_usuario_id()
      )
  )
);

-- 5.8. importacoes
drop policy if exists importacoes_select on public.importacoes;
create policy importacoes_select on public.importacoes
for select to authenticated
using (public.fn_tem_visao_ampla());

drop policy if exists importacoes_insert on public.importacoes;
create policy importacoes_insert on public.importacoes
for insert to authenticated
with check (
  public.fn_eh_gestao()
  and usuario_id = public.fn_meu_usuario_id()
);

drop policy if exists importacoes_update on public.importacoes;
create policy importacoes_update on public.importacoes
for update to authenticated
using (public.fn_eh_gestao())
with check (public.fn_eh_gestao());

-- 5.9. motivos_perda
drop policy if exists motivos_perda_select on public.motivos_perda;
create policy motivos_perda_select on public.motivos_perda
for select to authenticated
using (ativo is true or public.fn_tem_visao_ampla());

-- 5.10. auditoria (somente leitura para gestao e dpo; escrita via triggers/gestão)
drop policy if exists auditoria_select on public.auditoria;
create policy auditoria_select on public.auditoria
for select to authenticated
using (public.fn_tem_visao_ampla());

drop policy if exists auditoria_insert on public.auditoria;
create policy auditoria_insert on public.auditoria
for insert to authenticated
with check (
  public.fn_eh_gestao()
  and (usuario_id is null or usuario_id = public.fn_meu_usuario_id())
);