import {
  interpretarSigilo,
  normalizarCnj,
  normalizarDocumento,
  type CampoSistema,
  type ErroLinhaImportacao,
  type TipoPessoa,
} from './tipos-e-validadores';

export interface RegistroValidoPrevia {
  linhaNumero: number;
  numeroCnj: string;
  tribunal?: string;
  comarca?: string;
  orgaoJulgador?: string;
  classe?: string;
  assunto?: string;
  dataDistribuicao?: string;
  valorCausa?: number | null;
  nomePessoa: string;
  tipoPessoa: TipoPessoa;
  documento: string;
  polo: 'ativo' | 'passivo';
  advogadosConstituidos?: string;
}

export interface ResultadoPrevia {
  novos: RegistroValidoPrevia[];
  duplicados: Array<{ linhaNumero: number; numeroCnj: string }>;
  sigilosos: Array<{ linhaNumero: number; numeroCnj: string }>;
  invalidos: ErroLinhaImportacao[];
}

function parseValorMonetario(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;

  const limpo = String(valor)
    .replace(/[R$\s]/g, '')
    .replace(/\./g, '')
    .replace(',', '.');

  const parsed = Number(limpo);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizarPolo(valor: unknown): 'ativo' | 'passivo' {
  const texto = String(valor ?? '').trim().toLowerCase();
  if (
    ['passivo', 'reu', 'réu', 'reclamado', 'requerido', 'executado'].some((p) =>
      texto.includes(p)
    )
  ) {
    return 'passivo';
  }
  return 'ativo';
}

export function processarPreviaImportacao(
  linhas: Array<{ linhaNumero: number; raw: Record<string, unknown> }>,
  mapeamento: Record<string, string>,
  cnjsExistentes: Set<string>
): ResultadoPrevia {
  const resultado: ResultadoPrevia = {
    novos: [],
    duplicados: [],
    sigilosos: [],
    invalidos: [],
  };

  const cnjsNoMesmoLote = new Set<string>();

  for (const { linhaNumero, raw } of linhas) {
    const ler = (campo: Exclude<CampoSistema, 'linhaNumero'>) => {
      const coluna = mapeamento[campo];
      return coluna ? raw[coluna] : undefined;
    };

    const sigilo = interpretarSigilo(ler('sigilo') as string | boolean | null);
    const numeroCnj = normalizarCnj(ler('numeroCnj') as string | null);

    if (sigilo) {
      resultado.sigilosos.push({
        linhaNumero,
        numeroCnj: numeroCnj ?? String(ler('numeroCnj') ?? ''),
      });
      continue;
    }

    if (!numeroCnj) {
      resultado.invalidos.push({
        linhaNumero,
        numeroCnj: String(ler('numeroCnj') ?? ''),
        motivo: 'Número CNJ ausente ou inválido (deve conter 20 dígitos).',
      });
      continue;
    }

    if (cnjsExistentes.has(numeroCnj) || cnjsNoMesmoLote.has(numeroCnj)) {
      resultado.duplicados.push({ linhaNumero, numeroCnj });
      continue;
    }

    const docInfo = normalizarDocumento(ler('documento') as string | null);
    if (!docInfo) {
      resultado.invalidos.push({
        linhaNumero,
        numeroCnj,
        motivo: 'CPF/CNPJ ausente ou inválido.',
      });
      continue;
    }

    const nomePessoa = String(ler('nomePessoa') ?? '').trim();
    if (!nomePessoa) {
      resultado.invalidos.push({
        linhaNumero,
        numeroCnj,
        motivo: 'Nome da parte ausente.',
      });
      continue;
    }

    cnjsNoMesmoLote.add(numeroCnj);

    resultado.novos.push({
      linhaNumero,
      numeroCnj,
      tribunal: String(ler('tribunal') ?? '').trim() || undefined,
      comarca: String(ler('comarca') ?? '').trim() || undefined,
      orgaoJulgador: String(ler('orgaoJulgador') ?? '').trim() || undefined,
      classe: String(ler('classe') ?? '').trim() || undefined,
      assunto: String(ler('assunto') ?? '').trim() || undefined,
      dataDistribuicao: String(ler('dataDistribuicao') ?? '').trim() || undefined,
      valorCausa: parseValorMonetario(ler('valorCausa')),
      nomePessoa,
      tipoPessoa: docInfo.tipo,
      documento: docInfo.documento,
      polo: normalizarPolo(ler('polo')),
      advogadosConstituidos: String(ler('advogadosConstituidos') ?? '').trim() || undefined,
    });
  }

  return resultado;
}