"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createBrowserClient } from "@supabase/ssr";
import {
  obterOperadorAtivo,
  type PerfilOperador,
} from "@/lib/supabase/validar-acesso";

const supabase = createBrowserClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

type EtapaFunil =
  | "novo"
  | "contatado"
  | "em_negociacao"
  | "fechado"
  | "perdido"
  | "nao_contatar";

interface MotivoPerda {
  id: string;
  nome?: string;
  descricao?: string;
  motivo?: string;
  titulo?: string;
  label?: string;
}

interface LeadItem {
  id: string;
  consultor_id: string | null;
  etapa: EtapaFunil;
  motivo_perda_id: string | null;
  pessoas: {
    id: string;
    nome: string;
    documento: string;
    nao_contatar: boolean;
  } | null;
  processos: {
    id: string;
    numero_cnj: string;
    tribunal: string | null;
    comarca: string | null;
    classe: string | null;
    assunto: string | null;
    valor_causa: number | null;
  } | null;
}

interface InteracaoItem {
  id: string;
  lead_id: string;
  canal: string;
  resumo: string;
  autor_id?: string | null;
  created_at?: string;
}

const ETAPAS_FUNIL: { value: EtapaFunil; label: string; badgeClass: string }[] = [
  {
    value: "novo",
    label: "Novo",
    badgeClass: "bg-sky-500/15 text-sky-400 border-sky-500/30",
  },
  {
    value: "contatado",
    label: "Contatado",
    badgeClass: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  },
  {
    value: "em_negociacao",
    label: "Em Negociação",
    badgeClass: "bg-indigo-500/15 text-indigo-400 border-indigo-500/30",
  },
  {
    value: "fechado",
    label: "Fechado",
    badgeClass: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  },
  {
    value: "perdido",
    label: "Perdido",
    badgeClass: "bg-slate-500/15 text-slate-300 border-slate-500/30",
  },
  {
    value: "nao_contatar",
    label: "Não Contatar (LGPD)",
    badgeClass: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  },
];

const CANAIS_INTERACAO: { value: string; label: string }[] = [
  { value: "ligacao", label: "Ligação telefônica" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "email", label: "E-mail" },
  { value: "reuniao", label: "Reunião" },
];

function formatarCanal(valor: string): string {
  return CANAIS_INTERACAO.find((c) => c.value === valor)?.label || valor;
}

function formatarDocumento(doc?: string | null): string {
  if (!doc) return "—";
  const limpo = doc.replace(/\D/g, "");
  if (limpo.length === 11) {
    return limpo.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  }
  if (limpo.length === 14) {
    return limpo.replace(
      /(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/,
      "$1.$2.$3/$4-$5"
    );
  }
  return doc;
}

function obterTextoMotivo(m: MotivoPerda): string {
  return (
    m.nome ||
    m.descricao ||
    m.motivo ||
    m.titulo ||
    m.label ||
    Object.entries(m).find(
      ([k, v]) => k !== "id" && typeof v === "string" && v.trim().length > 0
    )?.[1] ||
    m.id
  );
}

export default function CarteiraLeadsPage() {
  const router = useRouter();
  const [operador, setOperador] = useState<PerfilOperador | null>(null);
  const [leads, setLeads] = useState<LeadItem[]>([]);
  const [motivosPerda, setMotivosPerda] = useState<MotivoPerda[]>([]);
  const [leadSelecionadoId, setLeadSelecionadoId] = useState<string | null>(
    null
  );
  const [interacoes, setInteracoes] = useState<InteracaoItem[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [salvandoEtapa, setSalvandoEtapa] = useState(false);
  const [salvandoInteracao, setSalvandoInteracao] = useState(false);

  const [busca, setBusca] = useState("");
  const [filtroEtapa, setFiltroEtapa] = useState<string>("todas");
  const [motivoPerdaSelecionado, setMotivoPerdaSelecionado] =
    useState<string>("");

  const [canalInteracao, setCanalInteracao] = useState("ligacao");
  const [descricaoInteracao, setDescricaoInteracao] = useState("");
  const [feedback, setFeedback] = useState<{
    tipo: "sucesso" | "erro";
    texto: string;
  } | null>(null);

  const leadSelecionado =
    leads.find((l) => l.id === leadSelecionadoId) || null;

  const temVisaoAmpla = operador
    ? ["gestao", "dpo"].includes(operador.perfil)
    : false;
  const podeImportar = operador?.perfil === "gestao";
  const podeOperarLead = operador
    ? ["gestao", "consultor"].includes(operador.perfil)
    : false;

  async function carregarDados() {
    setCarregando(true);

    const operadorAtivo = await obterOperadorAtivo();
    if (!operadorAtivo) {
      router.replace("/login");
      setCarregando(false);
      return;
    }

    setOperador(operadorAtivo);

    const isGestaoOuDpo = ["gestao", "dpo"].includes(operadorAtivo.perfil);

    let consultaLeads = supabase
      .from("leads")
      .select(
        `
        id,
        consultor_id,
        etapa,
        motivo_perda_id,
        pessoas (
          id,
          nome,
          documento,
          nao_contatar
        ),
        processos (
          id,
          numero_cnj,
          tribunal,
          comarca,
          classe,
          assunto,
          valor_causa
        )
      `
      )
      .order("id", { ascending: false });

    if (!isGestaoOuDpo) {
      consultaLeads = consultaLeads.eq("consultor_id", operadorAtivo.id);
    }

    const [leadsRes, motivosRes] = await Promise.all([
      consultaLeads,
      supabase.from("motivos_perda").select("*"),
    ]);

    if (leadsRes.error) {
      setFeedback({
        tipo: "erro",
        texto: `Erro ao carregar carteira: ${leadsRes.error.message}`,
      });
    } else {
      const lista = (leadsRes.data as unknown as LeadItem[]) || [];
      setLeads(lista);
      if (lista.length > 0) {
        const aindaExiste = lista.some((l) => l.id === leadSelecionadoId);
        if (!leadSelecionadoId || !aindaExiste) {
          setLeadSelecionadoId(lista[0].id);
        }
      } else {
        setLeadSelecionadoId(null);
      }
    }

    if (!motivosRes.error && motivosRes.data) {
      setMotivosPerda(motivosRes.data as MotivoPerda[]);
      if (motivosRes.data.length > 0) {
        setMotivoPerdaSelecionado(motivosRes.data[0].id);
      }
    }

    setCarregando(false);
  }

  async function carregarInteracoes(leadId: string) {
    const { data, error } = await supabase
      .from("interacoes")
      .select("*")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false });

    if (!error && data) {
      setInteracoes(data as InteracaoItem[]);
    } else {
      setInteracoes([]);
    }
  }

  useEffect(() => {
    carregarDados();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (leadSelecionadoId) {
      carregarInteracoes(leadSelecionadoId);
    } else {
      setInteracoes([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadSelecionadoId]);

  async function handleAtualizarEtapa(novaEtapa: EtapaFunil) {
    if (!leadSelecionado || !podeOperarLead) return;

    if (
      leadSelecionado.pessoas?.nao_contatar &&
      novaEtapa !== "nao_contatar"
    ) {
      setFeedback({
        tipo: "erro",
        texto:
          "Titular bloqueado pela LGPD (Não Contatar). Desbloqueie ou mantenha a restrição.",
      });
      return;
    }

    let motivoId: string | null = null;
    if (novaEtapa === "perdido") {
      motivoId =
        leadSelecionado.motivo_perda_id ||
        motivoPerdaSelecionado ||
        motivosPerda[0]?.id ||
        null;

      if (!motivoId) {
        setFeedback({
          tipo: "erro",
          texto:
            "Cadastre ao menos 1 registro na tabela motivos_perda para marcar um lead como Perdido.",
        });
        return;
      }
    }

    const etapaAnterior = leadSelecionado.etapa;
    const motivoAnterior = leadSelecionado.motivo_perda_id;

    setSalvandoEtapa(true);
    setFeedback(null);

    setLeads((prev) =>
      prev.map((item) =>
        item.id === leadSelecionado.id
          ? { ...item, etapa: novaEtapa, motivo_perda_id: motivoId }
          : item
      )
    );

    const { data: atualizados, error } = await supabase
      .from("leads")
      .update({
        etapa: novaEtapa,
        motivo_perda_id: motivoId,
      })
      .eq("id", leadSelecionado.id)
      .select("id");

    setSalvandoEtapa(false);

    if (error || !atualizados || atualizados.length === 0) {
      setLeads((prev) =>
        prev.map((item) =>
          item.id === leadSelecionado.id
            ? {
                ...item,
                etapa: etapaAnterior,
                motivo_perda_id: motivoAnterior,
              }
            : item
        )
      );
      setFeedback({
        tipo: "erro",
        texto: `Não foi possível atualizar a etapa: ${error?.message || "ação bloqueada por permissão ou regra LGPD"}`,
      });
      return;
    }

    const labelNova =
      ETAPAS_FUNIL.find((e) => e.value === novaEtapa)?.label || novaEtapa;
    setFeedback({
      tipo: "sucesso",
      texto: `Etapa atualizada para "${labelNova}".`,
    });
  }

  async function handleBloquearLGPD() {
    if (!leadSelecionado || !leadSelecionado.pessoas || !podeOperarLead) return;

    const confirmar = window.confirm(
      `Confirmar bloqueio LGPD (Não Contatar) para ${leadSelecionado.pessoas.nome}? Todos os leads deste titular serão bloqueados.`
    );
    if (!confirmar) return;

    setSalvandoEtapa(true);
    setFeedback(null);

    const pessoaId = leadSelecionado.pessoas.id;

    const { data: atualizadosPessoa, error: pessoaError } = await supabase
      .from("pessoas")
      .update({ nao_contatar: true })
      .eq("id", pessoaId)
      .select("id");

    setSalvandoEtapa(false);

    if (pessoaError || !atualizadosPessoa || atualizadosPessoa.length === 0) {
      setFeedback({
        tipo: "erro",
        texto: `Erro ao bloquear titular: ${pessoaError?.message || "nenhum registro atualizado"}`,
      });
      return;
    }

    setFeedback({
      tipo: "sucesso",
      texto: "Bloqueio LGPD registrado e aplicado em toda a carteira.",
    });
    await carregarDados();
  }

  async function handleSalvarInteracao(e: React.FormEvent) {
    e.preventDefault();
    if (!leadSelecionado || !podeOperarLead) return;

    if (
      leadSelecionado.pessoas?.nao_contatar ||
      leadSelecionado.etapa === "nao_contatar"
    ) {
      setFeedback({
        tipo: "erro",
        texto: "Ação bloqueada: titular marcado como Não Contatar (LGPD).",
      });
      return;
    }

    if (!descricaoInteracao.trim()) {
      setFeedback({
        tipo: "erro",
        texto: "Descreva o retorno do contato antes de salvar.",
      });
      return;
    }

    setSalvandoInteracao(true);
    setFeedback(null);

    const operadorAtual = await obterOperadorAtivo();
    if (!operadorAtual) {
      setSalvandoInteracao(false);
      router.replace("/login");
      return;
    }

    const { error } = await supabase.from("interacoes").insert({
      lead_id: leadSelecionado.id,
      canal: canalInteracao,
      resumo: descricaoInteracao.trim(),
      autor_id: operadorAtual.id,
    });

    setSalvandoInteracao(false);

    if (error) {
      setFeedback({
        tipo: "erro",
        texto: `Erro ao salvar interação: ${error.message}`,
      });
      return;
    }

    setDescricaoInteracao("");
    setFeedback({
      tipo: "sucesso",
      texto: "Interação registrada no histórico do lead.",
    });
    await carregarInteracoes(leadSelecionado.id);
  }

  async function handleSair() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  const leadsFiltrados = leads.filter((lead) => {
    const bateEtapa =
      filtroEtapa === "todas" ? true : lead.etapa === filtroEtapa;

    const termo = busca.trim().toLowerCase();
    if (!termo) return bateEtapa;

    const nome = lead.pessoas?.nome?.toLowerCase() || "";
    const doc = lead.pessoas?.documento?.toLowerCase() || "";
    const cnj = lead.processos?.numero_cnj?.toLowerCase() || "";
    const comarca = lead.processos?.comarca?.toLowerCase() || "";

    return (
      bateEtapa &&
      (nome.includes(termo) ||
        doc.includes(termo) ||
        cnj.includes(termo) ||
        comarca.includes(termo))
    );
  });

  function obterBadgeEtapa(etapa: EtapaFunil) {
    return (
      ETAPAS_FUNIL.find((e) => e.value === etapa) || {
        value: etapa,
        label: etapa,
        badgeClass: "bg-slate-500/15 text-slate-300 border-slate-500/30",
      }
    );
  }

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Cabeçalho */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-800 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              CRM Jurídico • Prospecção Ativa
            </p>
            <h1 className="text-2xl font-bold text-white mt-1">
              Carteira de Leads
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Gerencie etapas do funil, histórico de contatos e restrições LGPD.
            </p>
            {operador && (
              <p className="text-xs text-amber-300/90 mt-1.5">
                {operador.nome || operador.email} ({operador.perfil}) •{" "}
                {temVisaoAmpla
                  ? "Visão geral da operação"
                  : "Carteira exclusiva do consultor"}
              </p>
            )}
          </div>

          <div className="flex items-center gap-3">
            {podeImportar && (
              <Link
                href="/importacoes-pje"
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition"
              >
                + Nova Importação PJe
              </Link>
            )}
            <button
              type="button"
              onClick={handleSair}
              className="px-3.5 py-2 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-medium transition"
            >
              Sair
            </button>
          </div>
        </div>

        {/* Barra de Filtros */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-[#0D1322] border border-slate-800 rounded-xl p-4">
          <div className="md:col-span-2">
            <label className="block text-xs text-slate-400 mb-1.5">
              Buscar por parte, CPF/CNPJ, CNJ ou comarca
            </label>
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Ex.: Rio de Janeiro, Construtora, 0805678..."
              className="w-full rounded-lg bg-[#070B14] border border-slate-700 px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1.5">
              Filtrar por etapa
            </label>
            <select
              value={filtroEtapa}
              onChange={(e) => setFiltroEtapa(e.target.value)}
              className="w-full rounded-lg bg-[#070B14] border border-slate-700 px-3.5 py-2 text-sm text-slate-100 focus:outline-none focus:border-amber-500"
            >
              <option value="todas">Todas as etapas</option>
              {ETAPAS_FUNIL.map((etapa) => (
                <option key={etapa.value} value={etapa.value}>
                  {etapa.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Alerta de feedback */}
        {feedback && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm ${
              feedback.tipo === "sucesso"
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                : "bg-rose-500/10 border-rose-500/30 text-rose-300"
            }`}
          >
            {feedback.texto}
          </div>
        )}

        {/* Grade Principal */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Tabela de Leads */}
          <div className="lg:col-span-8 bg-[#0D1322] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h2 className="font-semibold text-white">
                Leads ({leadsFiltrados.length})
              </h2>
            </div>

            {carregando ? (
              <div className="p-8 text-center text-sm text-slate-400">
                Carregando carteira de leads...
              </div>
            ) : leadsFiltrados.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400">
                Nenhum lead encontrado com os filtros atuais.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-xs text-slate-400 uppercase">
                      <th className="py-3 px-4">Parte / Documento</th>
                      <th className="py-3 px-4">Processo (CNJ)</th>
                      <th className="py-3 px-4">Comarca / Classe</th>
                      <th className="py-3 px-4">Etapa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-sm">
                    {leadsFiltrados.map((lead) => {
                      const selecionado = lead.id === leadSelecionado?.id;
                      const badge = obterBadgeEtapa(lead.etapa);

                      return (
                        <tr
                          key={lead.id}
                          onClick={() => {
                            setLeadSelecionadoId(lead.id);
                            setFeedback(null);
                          }}
                          className={`cursor-pointer transition ${
                            selecionado
                              ? "bg-amber-500/10"
                              : "hover:bg-slate-800/40"
                          }`}
                        >
                          <td className="py-3.5 px-4">
                            <div className="font-medium text-white">
                              {lead.pessoas?.nome || "Parte não identificada"}
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5">
                              {formatarDocumento(lead.pessoas?.documento)}
                            </div>
                          </td>

                          <td className="py-3.5 px-4 font-mono text-xs text-slate-300">
                            {lead.processos?.numero_cnj || "—"}
                          </td>

                          <td className="py-3.5 px-4">
                            <div className="text-slate-200">
                              {lead.processos?.comarca || "—"}
                            </div>
                            <div className="text-xs text-slate-400 mt-0.5">
                              {lead.processos?.classe || "—"}
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${badge.badgeClass}`}
                            >
                              {badge.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Ficha Lateral do Lead */}
          <div className="lg:col-span-4 bg-[#0D1322] border border-slate-800 rounded-xl p-5 space-y-5">
            {!leadSelecionado ? (
              <p className="text-sm text-slate-400">
                Selecione um lead na tabela para abrir a ficha.
              </p>
            ) : (
              <>
                <div className="border-b border-slate-800 pb-4">
                  <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                    Ficha do Lead
                  </p>
                  <h3 className="text-lg font-bold text-white mt-1">
                    {leadSelecionado.pessoas?.nome}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {formatarDocumento(leadSelecionado.pessoas?.documento)}
                  </p>
                  <div className="mt-3 text-xs text-slate-300 space-y-1">
                    <p>
                      CNJ:{" "}
                      <span className="font-mono">
                        {leadSelecionado.processos?.numero_cnj || "—"}
                      </span>
                    </p>
                    <p>
                      {leadSelecionado.processos?.tribunal || "PJe"} •{" "}
                      {leadSelecionado.processos?.comarca || "Comarca N/I"}
                    </p>
                    {leadSelecionado.processos?.valor_causa != null && (
                      <p>
                        Valor da causa:{" "}
                        {Number(
                          leadSelecionado.processos.valor_causa
                        ).toLocaleString("pt-BR", {
                          style: "currency",
                          currency: "BRL",
                        })}
                      </p>
                    )}
                  </div>
                </div>

                {/* Etapa do Funil */}
                <div className="space-y-3">
                  <label className="block text-xs font-medium text-slate-300">
                    Etapa do funil {salvandoEtapa ? "(salvando...)" : ""}
                  </label>
                  <select
                    value={leadSelecionado.etapa}
                    disabled={salvandoEtapa || !podeOperarLead}
                    onChange={(e) =>
                      handleAtualizarEtapa(e.target.value as EtapaFunil)
                    }
                    className="w-full rounded-lg bg-[#070B14] border border-slate-700 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500 disabled:opacity-60"
                  >
                    {ETAPAS_FUNIL.map((etapa) => (
                      <option key={etapa.value} value={etapa.value}>
                        {etapa.label}
                      </option>
                    ))}
                  </select>

                  {motivosPerda.length > 0 && podeOperarLead && (
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        Motivo de perda (usado ao marcar como Perdido)
                      </label>
                      <select
                        value={motivoPerdaSelecionado}
                        onChange={(e) =>
                          setMotivoPerdaSelecionado(e.target.value)
                        }
                        className="w-full rounded-lg bg-[#070B14] border border-slate-700 px-3 py-2 text-xs text-slate-200"
                      >
                        {motivosPerda.map((m) => (
                          <option key={m.id} value={m.id}>
                            {obterTextoMotivo(m)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {podeOperarLead && (
                    <button
                      type="button"
                      onClick={handleBloquearLGPD}
                      disabled={
                        salvandoEtapa ||
                        Boolean(leadSelecionado.pessoas?.nao_contatar)
                      }
                      className="w-full py-2 px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-semibold transition disabled:opacity-50"
                    >
                      {leadSelecionado.pessoas?.nao_contatar
                        ? "Titular Bloqueado (Não Contatar • LGPD)"
                        : "Bloquear Titular (Não Contatar • LGPD)"}
                    </button>
                  )}
                </div>

                {/* Registrar Interação */}
                {podeOperarLead && (
                  <form
                    onSubmit={handleSalvarInteracao}
                    className="border-t border-slate-800 pt-4 space-y-3"
                  >
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Registrar Interação
                    </p>

                    <select
                      value={canalInteracao}
                      onChange={(e) => setCanalInteracao(e.target.value)}
                      disabled={Boolean(leadSelecionado.pessoas?.nao_contatar)}
                      className="w-full rounded-lg bg-[#070B14] border border-slate-700 px-3 py-2 text-sm text-slate-100"
                    >
                      {CANAIS_INTERACAO.map((canal) => (
                        <option key={canal.value} value={canal.value}>
                          {canal.label}
                        </option>
                      ))}
                    </select>

                    <textarea
                      rows={3}
                      value={descricaoInteracao}
                      onChange={(e) => setDescricaoInteracao(e.target.value)}
                      disabled={Boolean(leadSelecionado.pessoas?.nao_contatar)}
                      placeholder="Descreva o retorno do contato ou observação..."
                      className="w-full rounded-lg bg-[#070B14] border border-slate-700 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-amber-500 disabled:opacity-50"
                    />

                    <button
                      type="submit"
                      disabled={
                        salvandoInteracao ||
                        Boolean(leadSelecionado.pessoas?.nao_contatar)
                      }
                      className="w-full py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition disabled:opacity-50"
                    >
                      {salvandoInteracao ? "Salvando..." : "Salvar Interação"}
                    </button>
                  </form>
                )}

                {/* Histórico */}
                <div className="border-t border-slate-800 pt-4 space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Histórico ({interacoes.length})
                  </p>

                  {interacoes.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Nenhuma interação registrada.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {interacoes.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-lg bg-[#070B14] border border-slate-800 p-3 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between text-slate-400">
                            <span className="font-semibold text-amber-400">
                              {formatarCanal(item.canal)}
                            </span>
                            <span>
                              {item.created_at
                                ? new Date(item.created_at).toLocaleString("pt-BR")
                                : "Registrado"}
                            </span>
                          </div>
                          <p className="text-slate-200">{item.resumo}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}