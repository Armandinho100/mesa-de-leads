import * as XLSX from 'xlsx';
import Papa from 'papaparse';

export interface ArquivoPlanilhaLido {
  cabecalhos: string[];
  linhas: Array<{ linhaNumero: number; raw: Record<string, unknown> }>;
}

export async function lerPlanilhaPje(file: File): Promise<ArquivoPlanilhaLido> {
  const nome = file.name.toLowerCase();

  if (nome.endsWith('.csv')) {
    const texto = await file.text();
    const resultado = Papa.parse<Record<string, unknown>>(texto, {
      header: true,
      skipEmptyLines: true,
    });

    const cabecalhos = resultado.meta.fields ?? [];
    const linhas = resultado.data.map((raw, index) => ({
      linhaNumero: index + 2,
      raw,
    }));

    return { cabecalhos, linhas };
  }

  if (nome.endsWith('.xlsx') || nome.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const primeiraAba = workbook.SheetNames[0];
    const sheet = workbook.Sheets[primeiraAba];

    const dadosJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '',
    });

    const cabecalhos = dadosJson.length > 0 ? Object.keys(dadosJson[0]) : [];
    const linhas = dadosJson.map((raw, index) => ({
      linhaNumero: index + 2,
      raw,
    }));

    return { cabecalhos, linhas };
  }

  throw new Error('Formato não suportado. Envie um arquivo .CSV, .XLS ou .XLSX.');
}