import type { SupabaseClient } from '@supabase/supabase-js';
import type { ResultadoPrevia } from './analisador-previa-lote';

export interface ParametrosGravacaoImportacao {
  supabase: SupabaseClient;
  previa: ResultadoPrevia;
  arquivoNome: string;
  sistemaOrigem?: string;
  usuarioGestaoId: string;
  consultoresAtivosIds?: string[];
  ipOrigem?: string | null;
}

export interface ResumoGravacaoImportacao {
  importacaoId: string;
  processosCriados: number;
  leadsCriados: number;
  leadsBloqueadosLgpd: number;
  duplicados: number;
  sigilosos: number;
  invalidos: number;
}

export async function gravarImportacaoNoBanco({
  supabase,
  previa,
  arquivoNome,
  sistemaOrigem = 'PJe',
  usuarioGestaoId,
  consultoresAtivosIds = [],
  ipOrigem = null,
}: ParametrosGravacaoImportacao): Promise<ResumoGravacaoImportacao> {
  const { data: importacao, error: erroImportacao } = await supabase
    .from('importacoes')
    .insert({
      arquivo_nome: arquivoNome,
      sistema_origem: sistemaOrigem,
      usuario_id: usuarioGestaoId,
      total_novos: 0,
      total_duplicados: previa.duplicados.length,
      total_sigilosos: previa.sigilosos.length,
      total_invalidos: previa.invalidos.length,
      relatorio_erros: previa.invalidos.length > 0 ? previa.invalidos : null,
    })
    .select('id')
    .single();

  if (erroImportacao || !importacao) {
    throw new Error(
      `Falha ao criar registo de importação: ${erroImportacao?.message ?? 'erro desconhecido'}`
    );
  }

  const importacaoId = importacao.id as string;
  let processosCriados = 0;
  let leadsCriados = 0;
  let leadsBloqueadosLgpd = 0;
  let indiceRodizio = 0;

  for (const item of previa.novos) {
    const { data: processo, error: erroProcesso } = await supabase
      .from('processos')
      .insert({
        numero_cnj: item.numeroCnj,
        tribunal: item.tribunal ?? null,
        comarca: item.comarca ?? null,
        orgao_julgador: item.orgaoJulgador ?? null,
        classe: item.classe ?? null,
        assunto: item.assunto ?? null,
        data_distribuicao: item.dataDistribuicao || null,
        valor_causa: item.valorCausa ?? null,
        sigilo: false,
        extinto: false,
        importacao_id: importacaoId,
      })
      .select('id')
      .single();

    if (erroProcesso || !processo) {
      throw new Error(
        `Falha ao gravar processo ${item.numeroCnj}: ${erroProcesso?.message ?? 'erro desconhecido'}`
      );
    }

    processosCriados += 1;

    const { data: pessoaExistente } = await supabase
      .from('pessoas')
      .select('id, nao_contatar, nome')
      .eq('documento', item.documento)
      .maybeSingle();

    let pessoaId: string;
    let bloqueadaLgpd = false;

    if (pessoaExistente) {
      pessoaId = pessoaExistente.id as string;
      bloqueadaLgpd = Boolean(pessoaExistente.nao_contatar);

      if (!pessoaExistente.nome && item.nomePessoa) {
        await supabase
          .from('pessoas')
          .update({ nome: item.nomePessoa })
          .eq('id', pessoaId);
      }
    } else {
      const { data: novaPessoa, error: erroPessoa } = await supabase
        .from('pessoas')
        .insert({
          nome: item.nomePessoa,
          tipo: item.tipoPessoa,
          documento: item.documento,
          nao_contatar: false,
        })
        .select('id, nao_contatar')
        .single();

      if (erroPessoa || !novaPessoa) {
        throw new Error(
          `Falha ao gravar pessoa ${item.documento}: ${erroPessoa?.message ?? 'erro desconhecido'}`
        );
      }

      pessoaId = novaPessoa.id as string;
      bloqueadaLgpd = Boolean(novaPessoa.nao_contatar);
    }

    const { error: erroParte } = await supabase.from('partes').insert({
      processo_id: processo.id,
      pessoa_id: pessoaId,
      polo: item.polo,
      advogados_constituidos: item.advogadosConstituidos ?? null,
    });

    if (erroParte) {
      throw new Error(
        `Falha ao vincular parte no processo ${item.numeroCnj}: ${erroParte.message}`
      );
    }

    let consultorId: string | null = null;
    if (!bloqueadaLgpd && consultoresAtivosIds.length > 0) {
      consultorId = consultoresAtivosIds[indiceRodizio % consultoresAtivosIds.length];
      indiceRodizio += 1;
    }

    const { error: erroLead } = await supabase.from('leads').insert({
      processo_id: processo.id,
      pessoa_id: pessoaId,
      consultor_id: consultorId,
      etapa: bloqueadaLgpd ? 'nao_contatar' : 'novo',
      data_atribuicao: consultorId ? new Date().toISOString() : null,
    });

    if (erroLead) {
      throw new Error(
        `Falha ao criar lead para CNJ ${item.numeroCnj}: ${erroLead.message}`
      );
    }

    leadsCriados += 1;
    if (bloqueadaLgpd) {
      leadsBloqueadosLgpd += 1;
    }
  }

  await supabase
    .from('importacoes')
    .update({ total_novos: processosCriados })
    .eq('id', importacaoId);

  await supabase.from('auditoria').insert({
    usuario_id: usuarioGestaoId,
    acao: 'IMPORTACAO',
    entidade: 'importacoes',
    entidade_id: importacaoId,
    detalhes: {
      arquivo_nome: arquivoNome,
      sistema_origem: sistemaOrigem,
      processos_criados: processosCriados,
      leads_criados: leadsCriados,
      leads_bloqueados_lgpd: leadsBloqueadosLgpd,
      duplicados: previa.duplicados.length,
      sigilosos: previa.sigilosos.length,
      invalidos: previa.invalidos.length,
    },
    ip: ipOrigem ?? null,
  });

  return {
    importacaoId,
    processosCriados,
    leadsCriados,
    leadsBloqueadosLgpd,
    duplicados: previa.duplicados.length,
    sigilosos: previa.sigilosos.length,
    invalidos: previa.invalidos.length,
  };
}