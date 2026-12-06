import type { CampoSistema } from './tipos-e-validadores';

const SINONIMOS_COLUNAS: Record<Exclude<CampoSistema, 'linhaNumero'>, string[]> = {
  numeroCnj: ['numero cnj', 'cnj', 'processo', 'numero do processo', 'num processo', 'n processo'],
  tribunal: ['tribunal', 'trt', 'tj', 'trf', 'orgao'],
  comarca: ['comarca', 'jurisdicao', 'subsecao', 'cidade'],
  orgaoJulgador: ['orgao julgador', 'vara', 'juizado', 'turma', 'camara'],
  classe: ['classe', 'classe judicial', 'acao', 'tipo acao'],
  assunto: ['assunto', 'assunto principal', 'materia'],
  dataDistribuicao: ['data distribuicao', 'distribuicao', 'data autuacao', 'data ajuizamento', 'data'],
  valorCausa: ['valor da causa', 'valor causa', 'valor', 'causa'],
  sigilo: ['sigilo', 'segredo', 'segredo de justica', 'sigiloso'],
  nomePessoa: [
    'nome',
    'parte',
    'nome da parte',
    'cliente',
    'autor',
    'reu',
    'reclamante',
    'reclamado',
    'requerente',
    'requerido',
  ],
  documento: ['cpf', 'cnpj', 'cpf cnpj', 'documento', 'doc', 'cpf/cnpj'],
  polo: ['polo', 'tipo parte', 'participacao', 'lado'],
  advogadosConstituidos: ['advogado', 'advogados', 'advogados constituidos', 'patrono', 'procurador'],
};

function normalizarCabecalho(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sugerirMapeamento(
  cabecalhosPlanilha: string[]
): Partial<Record<Exclude<CampoSistema, 'linhaNumero'>, string>> {
  const sugestao: Partial<Record<Exclude<CampoSistema, 'linhaNumero'>, string>> = {};

  for (const cabecalhoOriginal of cabecalhosPlanilha) {
    const cabecalhoNorm = normalizarCabecalho(cabecalhoOriginal);

    for (const [campo, sinonimos] of Object.entries(SINONIMOS_COLUNAS) as Array<
      [Exclude<CampoSistema, 'linhaNumero'>, string[]]
    >) {
      if (sugestao[campo]) continue;
      if (sinonimos.some((s) => cabecalhoNorm === s || cabecalhoNorm.includes(s))) {
        sugestao[campo] = cabecalhoOriginal;
      }
    }
  }

  return sugestao;
}