-- 1. Bloquear INSERT em public.interacoes quando titular/lead está em Não Contatar (LGPD)
create or replace function public.fn_bloquear_interacao_lgpd()
returns trigger
language plpgsql
as $$
declare
  v_etapa text;
  v_nao_contatar boolean;
begin
  select
    l.etapa,
    coalesce(p.nao_contatar, false)
  into
    v_etapa,
    v_nao_contatar
  from public.leads l
  left join public.pessoas p on p.id = l.pessoa_id
  where l.id = new.lead_id;

  if not found then
    raise exception 'Lead % não encontrado.', new.lead_id;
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


-- 2. Bloquear INSERT/UPDATE indevido em public.leads para titular bloqueado pela LGPD
create or replace function public.fn_validar_lead_lgpd()
returns trigger
language plpgsql
as $$
declare
  v_pessoa_id uuid;
  v_nao_contatar boolean;
begin
  v_pessoa_id := coalesce(new.pessoa_id, old.pessoa_id);

  if v_pessoa_id is not null then
    select coalesce(nao_contatar, false)
    into v_nao_contatar
    from public.pessoas
    where id = v_pessoa_id;
  else
    v_nao_contatar := false;
  end if;

  if v_nao_contatar is true then
    if tg_op = 'INSERT' then
      new.etapa := 'nao_contatar';
      new.motivo_perda_id := null;
      return new;
    end if;

    if tg_op = 'UPDATE' and new.etapa is distinct from 'nao_contatar' then
      raise exception 'Operação bloqueada pela LGPD: titular com restrição Não Contatar não pode avançar no funil.'
        using errcode = 'P0001';
    end if;

    new.etapa := 'nao_contatar';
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


-- 3. Cascata automática quando public.pessoas.nao_contatar passa a ser true
create or replace function public.fn_cascata_bloqueio_pessoa_lgpd()
returns trigger
language plpgsql
as $$
begin
  if new.nao_contatar is true and coalesce(old.nao_contatar, false) is false then
    update public.leads
    set etapa = 'nao_contatar',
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
