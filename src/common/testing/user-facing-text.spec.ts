import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * TEXTO DE USUÁRIO NÃO CITA ROTA DE API.
 *
 * ---
 * O QUE ISTO EXISTE PARA IMPEDIR
 *
 * As mensagens desta API chegam à TELA. O `aloca-web` renderiza `message`,
 * `staleMonthsWarning`, `answers`, `doesNotAnswer` e companhia **como
 * vieram** — é a regra do rótulo que viaja com o dado, e ela existe para
 * que a frase não seja reescrita em dois lugares.
 *
 * A consequência é direta: uma frase como "Rode POST
 * /patrimony/snapshots/backfill" aparece para quem não tem terminal, ao
 * lado de um botão que faz exatamente isso. O texto vira ruído no melhor
 * caso e instrução impossível no pior.
 *
 * ---
 * O QUE FICA DE FORA, E POR QUÊ
 *
 * **Decoradores do Swagger (`@Api*`)** citam rota à vontade. Ali o leitor
 * é quem INTEGRA com a API, e "use POST /transactions" é a informação
 * certa para ele. Confundir os dois públicos seria trocar um problema por
 * outro.
 *
 * A distinção é o ponto do teste, e por isso ela é estrutural: o conteúdo
 * dos decoradores é removido do texto antes da varredura, com contagem de
 * parênteses — não por heurística de linha.
 *
 * ---
 * POR QUE VARRER O CÓDIGO, E NÃO UMA LISTA
 *
 * Uma varredura anterior no `aloca-web` achou oito ocorrências que os
 * testes não pegavam porque só liam templates. A lição é a mesma aqui:
 * mensagem de usuário nasce em service, em util, em constante exportada e
 * em DTO — e a única forma de não deixar buraco é ler tudo e excluir o que
 * for justificado, em vez de listar o que se lembra de incluir.
 */

/** Verbo HTTP seguido de caminho, e caminho de rota conhecida. */
const ROTA = new RegExp(
  [
    // "POST /transactions", "GET /tax/report/annual"
    String.raw`\b(GET|POST|PATCH|PUT|DELETE)\s+/`,
    // "/patrimony/snapshots", "/operations/12", "/transactions?accountId="
    String.raw`(?<![\w.])/(patrimony|tax|transactions|operations|accounts|categories|assets|custodians|budgets|imports|fixed-income|portfolio|dashboard|projection|auth|users)\b`,
    // Nomes de endpoint que aparecem sem barra.
    String.raw`\b(simulate-redemption|card-purchase)\b`,
  ].join('|'),
  'i',
);

/**
 * `backfill` NÃO está na lista de propósito.
 *
 * Sozinho ele é o nome de uma AÇÃO ("não existe backfill de MARKET"), não
 * de uma rota — e o `aloca-web` casa essa frase para classificar a recusa.
 * O que é proibido é o caminho: `POST /patrimony/snapshots/backfill` cai
 * na primeira alternativa acima.
 */

interface Ocorrencia {
  arquivo: string;
  linha: number;
  trecho: string;
}

function* arquivosFonte(dir: string): Generator<string> {
  for (const entrada of readdirSync(dir)) {
    if (entrada === 'node_modules' || entrada === 'dist') continue;
    const caminho = join(dir, entrada);
    if (statSync(caminho).isDirectory()) yield* arquivosFonte(caminho);
    else if (caminho.endsWith('.ts') && !caminho.endsWith('.spec.ts')) {
      yield caminho;
    }
  }
}

/** Comentários viram linhas em branco: numeração de linha preservada. */
function semComentarios(fonte: string): string {
  const semBloco = fonte.replace(/\/\*[\s\S]*?\*\//g, (m) =>
    '\n'.repeat((m.match(/\n/g) ?? []).length),
  );
  return semBloco.replace(/\/\/[^\n]*/g, '');
}

/**
 * Arquivos onde citar rota é o trabalho do arquivo.
 *
 * `main.ts` monta o Swagger: o texto do esquema de autenticação ("cole
 * aqui o accessToken retornado por POST /auth/login") é lido dentro do
 * `/api/docs`, por quem integra. Excluir o arquivo inteiro é mais honesto
 * que uma regra fina — ele não produz mensagem de usuário nenhuma.
 */
const FORA_DA_VARREDURA = ['src/main.ts'];

/**
 * Remove o conteúdo dos decoradores do Swagger, contando parênteses.
 *
 * Regex de uma linha não serve: as descrições são multilinha e concatenam
 * com `+`. Contar parênteses é o que faz o recorte terminar onde o
 * decorador termina, e não onde a primeira linha acaba.
 */
function semDecoradoresSwagger(fonte: string): string {
  return semDecoradores(fonte, /@Api\w*\s*\(/g);
}

/**
 * Remove o conteúdo dos decoradores que DECLARAM rota.
 *
 * `@Post('card-purchase')` e `@Get(':id/simulate-redemption')` são a
 * definição da rota, não texto para ninguém ler. Sem esta exclusão a
 * varredura acusaria o próprio roteamento — e o único jeito de "corrigir"
 * seria mudar a URL, que é o oposto do que ela existe para proteger.
 */
function semDecoradoresDeRota(fonte: string): string {
  return semDecoradores(fonte, /@(Get|Post|Patch|Put|Delete|Controller)\s*\(/g);
}

function semDecoradores(fonte: string, inicio: RegExp): string {
  let resultado = '';
  let i = 0;

  for (let m = inicio.exec(fonte); m; m = inicio.exec(fonte)) {
    if (m.index < i) continue;
    resultado += fonte.slice(i, m.index);

    let profundidade = 1;
    let j = m.index + m[0].length;
    while (j < fonte.length && profundidade > 0) {
      if (fonte[j] === '(') profundidade += 1;
      if (fonte[j] === ')') profundidade -= 1;
      j += 1;
    }
    // Preserva as quebras de linha do trecho removido.
    resultado += '\n'.repeat(
      (fonte.slice(m.index, j).match(/\n/g) ?? []).length,
    );
    i = j;
    inicio.lastIndex = j;
  }

  return resultado + fonte.slice(i);
}

function varrer(): Ocorrencia[] {
  const achados: Ocorrencia[] = [];

  for (const arquivo of arquivosFonte(join(__dirname, '..', '..'))) {
    const relativo = arquivo.replace(/.*\/src\//, 'src/');
    if (FORA_DA_VARREDURA.includes(relativo)) continue;

    const limpo = semDecoradoresDeRota(
      semDecoradoresSwagger(semComentarios(readFileSync(arquivo, 'utf8'))),
    );

    limpo.split('\n').forEach((linha, indice) => {
      // `import ... from '...'` tem caminho de módulo, não de rota.
      if (/^\s*import\s|from\s+['"]/.test(linha)) return;
      if (!/['"`]/.test(linha)) return;
      if (!ROTA.test(linha)) return;

      achados.push({
        arquivo: relativo,
        linha: indice + 1,
        trecho: linha.trim().slice(0, 100),
      });
    });
  }

  return achados;
}

describe('texto que chega ao usuário', () => {
  it('não cita rota de API, verbo HTTP nem nome de endpoint', () => {
    const achados = varrer();

    // A mensagem do erro lista o arquivo e a linha: quem quebrar isso
    // precisa saber ONDE, não só que quebrou.
    expect(achados.map((a) => `${a.arquivo}:${a.linha}  ${a.trecho}`)).toEqual(
      [],
    );
  });

  it('a varredura enxerga o código todo, não só um punhado de arquivos', () => {
    // Uma varredura que lê pouco passa por vazia. A anterior, no
    // aloca-web, deixou oito ocorrências passarem porque só lia templates.
    const arquivos = [...arquivosFonte(join(__dirname, '..', '..'))];

    expect(arquivos.length).toBeGreaterThan(100);
    expect(arquivos.some((f) => f.endsWith('transactions.service.ts'))).toBe(
      true,
    );
    expect(
      arquivos.some((f) => f.endsWith('patrimony-snapshot.service.ts')),
    ).toBe(true);
  });

  it('reconhece uma citação de rota quando existe — o teste não é vazio', () => {
    // Sem isto, um regex quebrado faria a suíte passar por não achar nada.
    expect(ROTA.test('Rode POST /patrimony/snapshots/backfill')).toBe(true);
    expect(ROTA.test('confira GET /tax/report/annual')).toBe(true);
    expect(ROTA.test('use simulate-redemption')).toBe(true);
    expect(ROTA.test('(/operations/42)')).toBe(true);
  });

  it('não acusa a DECLARAÇÃO da rota, que é o roteamento e não texto', () => {
    // Sem esta exclusão, o único jeito de "corrigir" seria mudar a URL —
    // o oposto do que a varredura protege.
    const fonte = "@Post('card-purchase')\n  criar() {}";
    expect(semDecoradoresDeRota(fonte)).not.toContain('card-purchase');
  });

  it('não confunde nome de AÇÃO com rota', () => {
    // "backfill" sozinho é ação, e o aloca-web casa essa frase para
    // classificar a recusa. O proibido é o caminho.
    expect(ROTA.test('Não existe backfill de MARKET')).toBe(false);
    expect(ROTA.test('POST /patrimony/snapshots/backfill')).toBe(true);
  });
});
