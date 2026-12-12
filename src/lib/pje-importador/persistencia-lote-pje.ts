import type { SupabaseClient } from '@supabase/supabase-js';
import type { ResultadoPrevia } from './analisador-previa-lote';

export interface ParametrosGravacaoImportacao {
  supabase: SupabaseClient;
  previa: ResultadoPrevia;
  arquivoNome: string;
  sistemaOrigem?: string;
  consultoresAtivosIds?: string[];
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
  consultoresAtivosIds = [],
}: ParametrosGravacaoImportacao): Promise<ResumoGravacaoImportacao> {
  const itensJson = previa.novos.map((item) => ({
    numeroCnj: item.numeroCnj,
    tribunal: item.tribunal ?? null,
    comarca: item.comarca ?? null,
    orgaoJulgador: item.orgaoJulgador ?? null,
    classe: item.classe ?? null,
    assunto: item.assunto ?? null,
    dataDistribuicao: item.dataDistribuicao ?? null,
    valorCausa: item.valorCausa ?? null,
    nomePessoa: item.nomePessoa,
    tipoPessoa: item.tipoPessoa,
    documento: item.documento,
    polo: item.polo,
    advogadosConstituidos: item.advogadosConstituidos ?? null,
  }));

  const { data, error } = await supabase.rpc('fn_importar_lote_pje', {
    p_arquivo_nome: arquivoNome,
    p_sistema_origem: sistemaOrigem,
    p_itens: itensJson,
    p_total_duplicados: previa.duplicados.length,
    p_total_sigilosos: previa.sigilosos.length,
    p_total_invalidos: previa.invalidos.length,
    p_relatorio_erros: previa.invalidos.length > 0 ? previa.invalidos : null,
    p_consultores_ids: consultoresAtivosIds.length > 0 ? consultoresAtivosIds : null,
  });

  if (error || !data) {
    throw new Error(
      `Falha ao gravar lote no banco via transação: ${error?.message ?? 'erro desconhecido'}`
    );
  }

  const payload = data as Record<string, unknown>;

  return {
    importacaoId: String(payload.importacaoId ?? ''),
    processosCriados: Number(payload.processosCriados ?? 0),
    leadsCriados: Number(payload.leadsCriados ?? 0),
    leadsBloqueadosLgpd: Number(payload.leadsBloqueadosLgpd ?? 0),
    duplicados: Number(payload.duplicados ?? previa.duplicados.length),
    sigilosos: Number(payload.sigilosos ?? previa.sigilosos.length),
    invalidos: Number(payload.invalidos ?? previa.invalidos.length),
  };
}