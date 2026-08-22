/**
 * Leitor de CSV escrito à mão, ~50 linhas, em vez de uma dependência.
 *
 * A razão é o histórico deste projeto: qualquer mexida no `package.json`
 * obriga a regenerar e verificar o lock com a major do deploy, e dois
 * deploys já caíram por esquecer disso. Um `npm install` para ler arquivo
 * separado por ponto e vírgula não se paga.
 *
 * Cobre o que o export da B3 usa: separador `;` ou `,` (detectado pela
 * linha de cabeçalho), aspas duplas com `""` escapado dentro, quebra de
 * linha CRLF ou LF, e BOM no início do arquivo — que o Excel escreve e
 * que, se não for removido, gruda em `Data do Negócio` e faz a detecção
 * de coluna falhar por um caractere invisível.
 */

export interface CsvTable {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

const BOM = '﻿';

/** Escolhe entre `;` e `,` pelo que aparece mais na primeira linha. */
function detectDelimiter(firstLine: string): string {
  let semicolons = 0;
  let commas = 0;
  let inQuotes = false;

  for (let i = 0; i < firstLine.length; i++) {
    const char = firstLine[i];
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char === ';') semicolons++;
    else if (!inQuotes && char === ',') commas++;
  }
  return semicolons >= commas ? ';' : ',';
}

export function parseCsv(content: string): CsvTable {
  const text = content.startsWith(BOM) ? content.slice(1) : content;
  const firstBreak = text.search(/\r?\n/);
  const delimiter = detectDelimiter(
    firstBreak === -1 ? text : text.slice(0, firstBreak),
  );

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushField = () => {
    row.push(field.trim());
    field = '';
  };
  const pushRow = () => {
    pushField();
    // Linha totalmente vazia não vira registro: o export costuma
    // terminar com uma quebra sobrando, e ela viraria uma linha de
    // campos vazios que o mapeamento tentaria interpretar.
    if (row.some((value) => value !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') inQuotes = true;
    else if (char === delimiter) pushField();
    else if (char === '\n') pushRow();
    else if (char !== '\r') field += char;
  }

  if (field !== '' || row.length > 0) pushRow();

  const [headers = [], ...body] = rows;
  return { headers, rows: body, delimiter };
}
