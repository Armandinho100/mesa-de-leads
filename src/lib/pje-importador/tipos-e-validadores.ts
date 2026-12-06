export type PerfilUsuario = 'gestao' | 'consultor' | 'dpo';
export type TipoPessoa = 'fisica' | 'juridica';

export interface LinhaImportacaoBruta {
  linhaNumero: number;
  numeroCnj?: string;
  tribunal?: string;
  comarca?: string;
  orgaoJulgador?: string;
  classe?: string;
  assunto?: string;
  dataDistribuicao?: string;
  valorCausa?: string | number;
  sigilo?: string | boolean;
  nomePessoa?: string;
  documento?: string;
  polo?: string;
  advogadosConstituidos?: string;
}

export type CampoSistema = keyof LinhaImportacaoBruta;

export interface ErroLinhaImportacao {
  linhaNumero: number;
  numeroCnj?: string;
  motivo: string;
}

export function apenasDigitos(valor: string | number | null | undefined): string {
  if (valor === null || valor === undefined) return '';
  return String(valor).replace(/\D/g, '');
}

export function normalizarCnj(valor: string | null | undefined): string | null {
  const digitos = apenasDigitos(valor);
  if (digitos.length !== 20) return null;

  const nnnnnnn = digitos.slice(0, 7);
  const dd = digitos.slice(7, 9);
  const aaaa = digitos.slice(9, 13);
  const j = digitos.slice(13, 14);
  const tr = digitos.slice(14, 16);
  const oooo = digitos.slice(16, 20);

  return `${nnnnnnn}-${dd}.${aaaa}.${j}.${tr}.${oooo}`;
}

export function validarCpf(cpfBruto: string): boolean {
  const cpf = apenasDigitos(cpfBruto);
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;

  let soma = 0;
  for (let i = 0; i < 9; i += 1) {
    soma += Number(cpf[i]) * (10 - i);
  }
  let resto = (soma * 10) % 11;
  if (resto === 10) resto = 0;
  if (resto !== Number(cpf[9])) return false;

  soma = 0;
  for (let i = 0; i < 10; i += 1) {
    soma += Number(cpf[i]) * (11 - i);
  }
  resto = (soma * 10) % 11;
  if (resto === 10) resto = 0;

  return resto === Number(cpf[10]);
}

export function validarCnpj(cnpjBruto: string): boolean {
  const cnpj = apenasDigitos(cnpjBruto);
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;

  const pesos1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const pesos2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  let soma = 0;
  for (let i = 0; i < 12; i += 1) {
    soma += Number(cnpj[i]) * pesos1[i];
  }
  let resto = soma % 11;
  const digito1 = resto < 2 ? 0 : 11 - resto;
  if (digito1 !== Number(cnpj[12])) return false;

  soma = 0;
  for (let i = 0; i < 13; i += 1) {
    soma += Number(cnpj[i]) * pesos2[i];
  }
  resto = soma % 11;
  const digito2 = resto < 2 ? 0 : 11 - resto;

  return digito2 === Number(cnpj[13]);
}

export function normalizarDocumento(
  docBruto: string | null | undefined
): { documento: string; tipo: TipoPessoa } | null {
  const digitos = apenasDigitos(docBruto);
  if (digitos.length === 11 && validarCpf(digitos)) {
    return { documento: digitos, tipo: 'fisica' };
  }
  if (digitos.length === 14 && validarCnpj(digitos)) {
    return { documento: digitos, tipo: 'juridica' };
  }
  return null;
}

export function interpretarSigilo(valor: string | boolean | null | undefined): boolean {
  if (typeof valor === 'boolean') return valor;
  if (!valor) return false;
  const texto = String(valor).trim().toLowerCase();
  return [
    'sim',
    's',
    'true',
    '1',
    'sigiloso',
    'segredo',
    'segredo de justiça',
    'segredo de justica',
  ].includes(texto);
}