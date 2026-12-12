'use client';

import { useEffect, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { criarClienteNavegador } from '@/lib/supabase/navegador';
import { lerPlanilhaPje, type ArquivoPlanilhaLido } from '@/lib/pje-importador/leitor-planilhas-pje';
import { sugerirMapeamento } from '@/lib/pje-importador/mapeador-colunas-pje';
import {
  processarPreviaImportacao,
  type ResultadoPrevia,
} from '@/lib/pje-importador/analisador-previa-lote';
import {
  gravarImportacaoNoBanco,
  type ResumoGravacaoImportacao,
} from '@/lib/pje-importador/persistencia-lote-pje';
import type { CampoSistema, PerfilUsuario } from '@/lib/pje-importador/tipos-e-validadores';

interface UsuarioLogado {
  id: string;
  nome: string | null;
  perfil: PerfilUsuario;
}

interface HistoricoImportacao {
  id: string;
  arquivo_nome: string;
  sistema_origem: string | null;
  total_novos: number;
  total_duplicados: number;
  total_sigilosos: number;
  total_invalidos: number;
  created_at: string;
}

const CAMPOS_MAPEAMENTO: Array<{
  chave: Exclude<CampoSistema, 'linhaNumero'>;
  rotulo: string;
  obrigatorio?: boolean;
}> = [
  { chave: 'numeroCnj', rotulo: 'Número CNJ', obrigatorio: true },
  { chave: 'nomePessoa', rotulo: 'Nome da Parte', obrigatorio: true },
  { chave: 'documento', rotulo: 'CPF / CNPJ', obrigatorio: true },
  { chave: 'polo', rotulo: 'Polo (Ativo / Passivo)' },
  { chave: 'sigilo', rotulo: 'Sigilo / Segredo de Justiça' },
  { chave: 'tribunal', rotulo: 'Tribunal' },
  { chave: 'comarca', rotulo: 'Comarca' },
  { chave: 'orgaoJulgador', rotulo: 'Órgão Julgador / Vara' },
  { chave: 'classe', rotulo: 'Classe Judicial' },
  { chave: 'assunto', rotulo: 'Assunto' },
  { chave: 'dataDistribuicao', rotulo: 'Data de Distribuição' },
  { chave: 'valorCausa', rotulo: 'Valor da Causa' },
  { chave: 'advogadosConstituidos', rotulo: 'Advogados Constituídos' },
];

export default function PaginaImportacoesPje() {
  const router = useRouter();
  const [usuario, setUsuario] = useState<UsuarioLogado | null>(null);
  const [verificandoAcesso, setVerificandoAcesso] = useState(true);

  const [arquivoNome, setArquivoNome] = useState('');
  const [sistemaOrigem, setSistemaOrigem] = useState('PJe');
  const [planilhaLida, setPlanilhaLida] = useState<ArquivoPlanilhaLido | null>(null);
  const [mapeamento, setMapeamento] = useState<Record<string, string>>({});
  const [previa, setPrevia] = useState<ResultadoPrevia | null>(null);
  const [resumoGravacao, setResumoGravacao] = useState<ResumoGravacaoImportacao | null>(null);

  const [historico, setHistorico] = useState<HistoricoImportacao[]>([]);
  const [processando, setProcessando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function carregarHistorico() {
    const supabase = criarClienteNavegador();
    const { data } = await supabase
      .from('importacoes')
      .select(
        'id, arquivo_nome, sistema_origem, total_novos, total_duplicados, total_sigilosos, total_invalidos, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(15);

    if (data) {
      setHistorico(data as HistoricoImportacao[]);
    }
  }

  useEffect(() => {
    async function validarSessao() {
      const supabase = criarClienteNavegador();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        router.replace('/login');
        return;
      }

      const { data: registroUsuario } = await supabase
        .from('usuarios')
        .select('id, nome, perfil, ativo')
        .or(`auth_user_id.eq.${user.id},id.eq.${user.id}`)
        .maybeSingle();

      if (!registroUsuario || !registroUsuario.ativo) {
        await supabase.auth.signOut();
        router.replace('/login');
        return;
      }

      if (!['gestao', 'dpo'].includes(registroUsuario.perfil)) {
        router.replace('/carteira-leads');
        return;
      }

      setUsuario({
        id: registroUsuario.id,
        nome: registroUsuario.nome,
        perfil: registroUsuario.perfil as PerfilUsuario,
      });
      setVerificandoAcesso(false);
      await carregarHistorico();
    }

    validarSessao();
  }, [router]);

  async function aoSelecionarArquivo(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.target.files?.[0];
    if (!arquivo) return;

    setErro(null);
    setPrevia(null);
    setResumoGravacao(null);
    setProcessando(true);

    try {
      const lido = await lerPlanilhaPje(arquivo);
      if (lido.linhas.length === 0) {
        setErro('A planilha está vazia ou não possui linhas de dados.');
        return;
      }

      const sugestao = sugerirMapeamento(lido.cabecalhos);
      const mapeamentoInicial: Record<string, string> = {};
      for (const [k, v] of Object.entries(sugestao)) {
        if (v) mapeamentoInicial[k] = v;
      }

      setArquivoNome(arquivo.name);
      setPlanilhaLida(lido);
      setMapeamento(mapeamentoInicial);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao ler o arquivo.');
    } finally {
      setProcessando(false);
    }
  }

  async function aoGerarPrevia() {
    if (!planilhaLida) return;

    if (!mapeamento.numeroCnj || !mapeamento.nomePessoa || !mapeamento.documento) {
      setErro(
        'Mapeie os 3 campos obrigatórios (Número CNJ, Nome da Parte e CPF/CNPJ) antes de analisar.'
      );
      return;
    }

    setErro(null);
    setResumoGravacao(null);
    setProcessando(true);

    try {
      const supabase = criarClienteNavegador();
      const { data: processosExistentes, error: erroConsulta } = await supabase
        .from('processos')
        .select('numero_cnj');

      if (erroConsulta) {
        throw new Error(`Erro ao consultar processos existentes: ${erroConsulta.message}`);
      }

      const cnjsExistentes = new Set<string>(
        (processosExistentes ?? []).map((p) => String(p.numero_cnj))
      );

      const resultadoPrevia = processarPreviaImportacao(
        planilhaLida.linhas,
        mapeamento,
        cnjsExistentes
      );

      setPrevia(resultadoPrevia);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao gerar prévia da importação.');
    } finally {
      setProcessando(false);
    }
  }

  async function aoConfirmarGravacao() {
    if (!previa || !usuario) return;

    setErro(null);
    setProcessando(true);

    try {
      const supabase = criarClienteNavegador();

      const { data: consultores } = await supabase
        .from('usuarios')
        .select('id')
        .eq('perfil', 'consultor')
        .eq('ativo', true);

      const consultoresAtivosIds = (consultores ?? []).map((c) => String(c.id));

      const resumo = await gravarImportacaoNoBanco({
        supabase,
        previa,
        arquivoNome,
        sistemaOrigem,
        usuarioGestaoId: usuario.id,
        consultoresAtivosIds,
      });

      setResumoGravacao(resumo);
      setPrevia(null);
      setPlanilhaLida(null);
      await carregarHistorico();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao gravar lote no banco.');
    } finally {
      setProcessando(false);
    }
  }

  async function aoSair() {
    const supabase = criarClienteNavegador();
    await supabase.auth.signOut();
    router.replace('/login');
  }

  if (verificandoAcesso) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center">
        Verificando permissões...
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 px-6 py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div>
            <span className="text-xs font-medium uppercase tracking-wider text-amber-400">
              CRM Jurídico • {usuario?.perfil === 'dpo' ? 'DPO / Conformidade' : 'Gestão'}
            </span>
            <h1 className="text-xl font-semibold text-white">Importação de Lotes PJe</h1>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/carteira-leads"
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
            >
              Ver Carteira de Leads
            </Link>
            <span className="hidden sm:inline text-sm text-slate-400">
              {usuario?.nome ?? 'Operador'}
            </span>
            <button
              type="button"
              onClick={aoSair}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Sair
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-8 px-6 py-8">
        {erro && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {erro}
          </div>
        )}

        {resumoGravacao && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-sm text-emerald-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-emerald-300">
                Importação concluída com sucesso!
              </p>
              <Link
                href="/carteira-leads"
                className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Abrir Leads na Carteira →
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div>Processos criados: <strong>{resumoGravacao.processosCriados}</strong></div>
              <div>Leads gerados: <strong>{resumoGravacao.leadsCriados}</strong></div>
              <div>Bloqueados LGPD: <strong>{resumoGravacao.leadsBloqueadosLgpd}</strong></div>
              <div>Duplicados: <strong>{resumoGravacao.duplicados}</strong></div>
              <div>Sigilosos / Inválidos: <strong>{resumoGravacao.sigilosos + resumoGravacao.invalidos}</strong></div>
            </div>
          </div>
        )}

        {/* Passo 1: Upload */}
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-base font-semibold text-white">1. Selecionar planilha do PJe</h2>
          <p className="mt-1 text-sm text-slate-400">
            Envie arquivos exportados em formato <strong>.CSV</strong>, <strong>.XLS</strong> ou <strong>.XLSX</strong>.
          </p>

          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-400 mb-1.5">
                Arquivo da planilha
              </label>
              <input
                type="file"
                accept=".csv,.xls,.xlsx"
                onChange={aoSelecionarArquivo}
                disabled={processando}
                className="block w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-300 file:mr-4 file:rounded-md file:border-0 file:bg-amber-500 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-950 hover:file:bg-amber-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">
                Sistema de origem
              </label>
              <select
                value={sistemaOrigem}
                onChange={(e) => setSistemaOrigem(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white focus:border-amber-500 focus:outline-none"
              >
                <option value="PJe">PJe</option>
                <option value="ESAJ">e-SAJ</option>
                <option value="PROJUDI">PROJUDI</option>
                <option value="EPROC">eproc</option>
              </select>
            </div>
          </div>
        </section>

        {/* Passo 2: Mapeamento */}
        {planilhaLida && (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-white">2. Conferir mapeamento de colunas</h2>
                <p className="mt-1 text-sm text-slate-400">
                  Arquivo <strong>{arquivoNome}</strong> • {planilhaLida.linhas.length} linha(s) detectada(s).
                </p>
              </div>
              <button
                type="button"
                onClick={aoGerarPrevia}
                disabled={processando}
                className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {processando ? 'Analisando...' : 'Analisar e Gerar Prévia'}
              </button>
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {CAMPOS_MAPEAMENTO.map((campo) => (
                <div key={campo.chave}>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    {campo.rotulo}
                    {campo.obrigatorio && <span className="ml-1 text-amber-400">*</span>}
                  </label>
                  <select
                    value={mapeamento[campo.chave] ?? ''}
                    onChange={(e) =>
                      setMapeamento((prev) => ({
                        ...prev,
                        [campo.chave]: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  >
                    <option value="">-- Ignorar / Não mapear --</option>
                    {planilhaLida.cabecalhos.map((cab) => (
                      <option key={cab} value={cab}>
                        {cab}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Passo 3: Prévia */}
        {previa && (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-white">3. Prévia de Validação do Lote</h2>
                <p className="mt-1 text-sm text-slate-400">
                  Processos sigilosos e duplicados serão descartados automaticamente.
                </p>
              </div>

              <button
                type="button"
                onClick={aoConfirmarGravacao}
                disabled={processando || previa.novos.length === 0}
                className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {processando
                  ? 'Gravando no banco...'
                  : `Confirmar Importação (${previa.novos.length} novo(s))`}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
                <span className="text-xs text-emerald-300">Novos válidos</span>
                <p className="mt-1 text-2xl font-bold text-white">{previa.novos.length}</p>
              </div>
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
                <span className="text-xs text-amber-300">Duplicados</span>
                <p className="mt-1 text-2xl font-bold text-white">{previa.duplicados.length}</p>
              </div>
              <div className="rounded-lg border border-purple-500/30 bg-purple-500/10 p-4">
                <span className="text-xs text-purple-300">Sigilosos (barrados)</span>
                <p className="mt-1 text-2xl font-bold text-white">{previa.sigilosos.length}</p>
              </div>
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4">
                <span className="text-xs text-red-300">Inválidos</span>
                <p className="mt-1 text-2xl font-bold text-white">{previa.invalidos.length}</p>
              </div>
            </div>

            {previa.novos.length > 0 && (
              <div>
                <h3 className="text-sm font-medium text-slate-300 mb-2">
                  Amostra de registros novos ({previa.novos.length})
                </h3>
                <div className="overflow-x-auto rounded-lg border border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Linha</th>
                        <th className="px-3 py-2">CNJ</th>
                        <th className="px-3 py-2">Parte</th>
                        <th className="px-3 py-2">Documento</th>
                        <th className="px-3 py-2">Polo</th>
                        <th className="px-3 py-2">Comarca</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {previa.novos.slice(0, 10).map((item) => (
                        <tr key={item.linhaNumero} className="text-slate-200">
                          <td className="px-3 py-2">{item.linhaNumero}</td>
                          <td className="px-3 py-2 font-mono">{item.numeroCnj}</td>
                          <td className="px-3 py-2">{item.nomePessoa}</td>
                          <td className="px-3 py-2 font-mono">{item.documento}</td>
                          <td className="px-3 py-2 capitalize">{item.polo}</td>
                          <td className="px-3 py-2">{item.comarca ?? '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {previa.invalidos.length > 0 && (
              <div>
                <h3 className="text-sm font-medium text-red-300 mb-2">
                  Linhas inválidas ({previa.invalidos.length})
                </h3>
                <div className="overflow-x-auto rounded-lg border border-red-500/20">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 text-slate-400">
                      <tr>
                        <th className="px-3 py-2">Linha</th>
                        <th className="px-3 py-2">CNJ informado</th>
                        <th className="px-3 py-2">Motivo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {previa.invalidos.slice(0, 20).map((err, idx) => (
                        <tr key={`${err.linhaNumero}-${idx}`} className="text-slate-300">
                          <td className="px-3 py-2">{err.linhaNumero}</td>
                          <td className="px-3 py-2 font-mono">{err.numeroCnj || '-'}</td>
                          <td className="px-3 py-2 text-red-300">{err.motivo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Histórico */}
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
          <h2 className="text-base font-semibold text-white">Histórico de Importações</h2>
          <div className="mt-4 overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Data</th>
                  <th className="px-3 py-2.5">Arquivo</th>
                  <th className="px-3 py-2.5">Sistema</th>
                  <th className="px-3 py-2.5">Novos</th>
                  <th className="px-3 py-2.5">Duplicados</th>
                  <th className="px-3 py-2.5">Sigilosos</th>
                  <th className="px-3 py-2.5">Inválidos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {historico.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                      Nenhuma importação registrada ainda.
                    </td>
                  </tr>
                ) : (
                  historico.map((imp) => (
                    <tr key={imp.id} className="text-slate-200">
                      <td className="px-3 py-2.5">
                        {new Date(imp.created_at).toLocaleString('pt-BR')}
                      </td>
                      <td className="px-3 py-2.5 font-medium">{imp.arquivo_nome}</td>
                      <td className="px-3 py-2.5">{imp.sistema_origem ?? 'PJe'}</td>
                      <td className="px-3 py-2.5 text-emerald-400 font-semibold">{imp.total_novos}</td>
                      <td className="px-3 py-2.5 text-amber-400">{imp.total_duplicados}</td>
                      <td className="px-3 py-2.5 text-purple-400">{imp.total_sigilosos}</td>
                      <td className="px-3 py-2.5 text-red-400">{imp.total_invalidos}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}