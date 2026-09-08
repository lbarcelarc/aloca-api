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
 * `backfill` SAIU DA LISTA DE PERMITIDOS EM 30/08/2026.
 *
 * Ele estava liberado por um motivo que deixou de existir: o `aloca-web`
 * casava a frase "não existe backfill de MARKET" para classificar a recusa,
 * então proibir a palavra teria quebrado a tela. Aquela recusa foi extinta
 * e a classificação lá virou por STATUS (`patrimony-capture-failure.ts`) —
 * conferido antes de escrever esta regra.
 *
 * Com o acoplamento desfeito, sobra o que a palavra é: jargão de quem
 * mantém o sistema. Na tela o botão se chama "Reconstruir série", e uma
 * frase mandando fazer "o backfill" manda fazer algo que não existe em
 * controle nenhum. Ver `JARGAO`.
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

/**
 * ---------------------------------------------------------------------------
 * AS QUATRO FAMÍLIAS QUE ESTA VARREDURA PASSOU A PEGAR (30/08/2026)
 * ---------------------------------------------------------------------------
 *
 * Citar rota era o defeito conhecido, e a varredura o cobria. A validação em
 * tela do `aloca-web` achou outros quatro, todos da mesma raiz: a mensagem
 * chega renderizada como veio, então TUDO o que ela carrega chega junto —
 * inclusive o vocabulário do contrato e o formato das máquinas.
 *
 * 1. **Nome de campo do contrato.** `basis MARKET`, `noteCosts`,
 *    `closingDay e dueDay`. Quem lê não tem contrato; tem tela. E `noteCosts`
 *    mandava informar algo num campo cujo nome na tela é "nota de corretagem".
 * 2. **Jargão de manutenção.** `backfill`, onde o botão se chama "Reconstruir
 *    série". A instrução não tem como ser seguida.
 * 3. **Data ISO.** `2026-08-30` e `2026-08` dentro de frase, num app que
 *    escreve 30/08/2026 e "Agosto de 2026" em todo o resto da mesma tela.
 * 4. **Plural entre parênteses.** `posição(ões)`, `não pôde(ram) ser
 *    apurada(s)` — quatro parênteses numa frase, para um item, com a
 *    contagem disponível na mesma linha.
 *
 * ---
 * POR QUE A VARREDURA É POR LITERAL, E NÃO POR LINHA
 *
 * A regra da rota é por linha porque uma citação de rota é rara e específica.
 * Estas quatro não são: camelCase aparece em SQL, em chave de mapa, em log de
 * invariante. Varrer linha daria centenas de falsos positivos e o teste seria
 * desligado na primeira semana — que é a forma mais comum de uma guarda
 * morrer. Por isso o alvo é o LITERAL, e só o que parecer PROSA.
 *
 * ---
 * O QUE FICA DE FORA, E POR QUE CADA UM
 *
 * - **Migrations**: rodam no deploy, e quem lê é quem opera.
 * - **`throw new Error(` e `InternalServerErrorException(`**: estado
 *   impossível. O público é quem vai depurar, e ali o nome interno É a
 *   informação — trocá-lo por "algo deu errado" apagaria o diagnóstico.
 *   A linha é estrutural: exceção de 4xx/409 é contrato com o cliente;
 *   `Error` e 500 são bug.
 * - **SQL**: `"userId"`, `CASE WHEN` — é a linguagem do banco, não texto.
 * - **Mensagem de class-validator prefixada pelo campo** (`initialBalance
 *   deve ser…`): o `aloca-web` casa o prefixo com o controle do formulário e
 *   MOSTRA SÓ A REGRA, sem o nome do campo — conferido em
 *   `core/http/api-errors.ts`. O nome não chega à tela.
 * - **Expressão já formatada** (`${dataBr(x)}`, `${contar(n, …)}`): é
 *   exatamente o conserto. Sem esta exclusão a guarda acusaria o código
 *   corrigido, e o único jeito de silenciá-la seria voltar ao ISO.
 */

/** Trecho que só faz sentido para máquina ou para o banco. */
const SQL =
  /\b(SELECT|INSERT|UPDATE|CREATE|ALTER|DROP|JOIN|VALUES|CONSTRAINT|COALESCE|CASE WHEN|IS NULL|IS NOT NULL)\b/;

/** "initialBalance deve ser…" — o front corta o prefixo antes de exibir. */
const CAMPO_PREFIXO = /^[a-z][a-zA-Z]*\s+(deve|aceita|precisa|não)\b/;

/** Três palavras seguidas: o que distingue frase de chave e de fragmento. */
const PROSA = /[a-zà-ú]{3,}\s+[a-zà-ú]{2,}\s+[a-zà-ú]{2,}/i;

/** Os formatadores de `common/text/pt-br` — usá-los É a correção. */
const FORMATADO =
  /\b(dataBr|mesBr|MesBr|contar|concordar|dinheiroBr|decimalBr)\s*\(/;

/**
 * Identificador que carrega data, dentro de `${…}` ou colado por `+`.
 *
 * Um limite de PALAVRA não serve: os nomes reais são camelCase, e ali o
 * radical vem sempre grudado — `priceAsOf`, `coveredThrough`, `firstTradeDate`.
 * Exigir `[^a-zA-Z]` antes deixou `composition.priceAsOf` passar, e a data ISO
 * dele só apareceu quando um teste de outra suíte imprimiu a frase montada.
 *
 * O preço de afrouxar o limite são os falsos amigos — `candidate` contém
 * "date" e não é data. Eles são nomeados aqui, e não deduzidos: a lista é
 * curta, e um nome novo que dê falso positivo se resolve acrescentando-o,
 * não relaxando a regra.
 *
 * `created`, `updated` e `isostring` entraram depois, em 31/08/2026: um 409
 * da importação interpolava `${batch.createdAt.toISOString().slice(0, 10)}`
 * e a varredura passou por ele. Nenhum dos radicais anteriores aparecia no
 * nome — a data estava na CHAMADA, não no identificador. Foi encontrado ao
 * converter os 409, não por esta guarda, que é a terceira vez que o alcance
 * dela precisou ser alargado por um caso real.
 */
const FALSOS_AMIGOS = /\b(candidate|update|mandate|validate|candidatos?)\b/gi;
const RADICAL_DE_DATA =
  /(date|month|asof|cutoff|through|mes\b|created|updated|isostring)/i;

function pareceData(expressao: string): boolean {
  return RADICAL_DE_DATA.test(expressao.replace(FALSOS_AMIGOS, ''));
}

const CAMEL_CASE = /\b[a-z]+[A-Z][a-zA-Z]*\b/;
const BASIS_ENUM = /\bbasis\s+(MARKET|COST)\b/;
const JARGAO = /\bbackfill\b/i;
const PLURAL_PARENTESE = /\((?:ões|es|s|ram|aram|eis|is|a)\)/;
const DATA_ISO = /\b\d{4}-\d{2}(-\d{2})?\b/;

/**
 * DECIMAL COM PONTO — a quarta família, e a MESMA doença das três anteriores.
 *
 * `toFixed(2)` devolve `300.00`. Isso está CERTO no payload: é o formato do
 * contrato, é como o `DecimalSerializerInterceptor` serializa todo valor
 * monetário, e `1234.50` não tem ambiguidade entre máquinas. O erro é o de
 * sempre — interpolar o formato do contrato DENTRO de frase, e a frase chega
 * à tela como veio.
 *
 * Medido em 08/09/2026, e é o caso que trouxe esta família: a ressalva do
 * ganho saía *"somando R$ 300.00"* num app inteiro em português, ao lado de
 * uma barra que o `aloca-web` escreve "R$ 300,00". Mesmo número, duas
 * grafias, na mesma tela. Havia uma segunda ocorrência no
 * `AccountsService`, achada só porque eu fui procurar — que é exatamente a
 * condição que esta guarda existe para eliminar.
 *
 * ---
 * OS DOIS SINAIS, E POR QUE O LITERAL SOZINHO NÃO BASTA
 *
 * O número raramente está escrito no literal: ele é INTERPOLADO. Por isso o
 * sinal forte é a EXPRESSÃO — um `.toFixed(` colado na frase —, no mesmo
 * desenho que `pareceData` já usa para a data. O literal cobre o caso do
 * número escrito à mão dentro da frase.
 *
 * ---
 * O QUE ISTO NÃO ACUSA, E É DELIBERADO
 *
 * - **`ex: "123.45"` nas mensagens de DTO** (`amount deve ser um valor
 *   monetário válido, ex: "123.45"`). Ali o ponto está CERTO: a frase ensina
 *   o que digitar no campo, e o campo aceita ponto. Já saem por
 *   `CAMPO_PREFIXO`, que existia antes desta família — e a coincidência não é
 *   sorte: as duas exclusões têm a mesma razão, que é a frase falar do
 *   FORMATO DE ENTRADA e não de um valor.
 * - **Inteiro** (`3 posições`, `10000 linhas`, `2 MB`). Inteiro não tem
 *   separador decimal, e `contar` já cuida do plural. Exigir vírgula onde não
 *   há casa decimal seria ruído.
 * - **Milhar em pt-BR** (`1.234,56`): o `(?!\d)` depois das duas casas o
 *   deixa passar, porque ali o ponto JÁ é o separador de milhar correto.
 */
const DECIMAL_PONTO = /\d\.\d{2}(?!\d)/;
const NUMERO_CRU = /\.toFixed\s*\(/;

interface Literal {
  texto: string;
  expressoes: string[];
  linha: number;
}

/**
 * Literais de string, com a linha de cada um — E OS PEDAÇOS CONCATENADOS
 * JUNTADOS ANTES DE OLHAR.
 *
 * Esta parte nasceu de um caso plantado que a guarda deixou passar. As
 * mensagens desta API são escritas em pedaços:
 *
 *     'Cartão de crédito exige o dia de fechamento: ' +
 *       'a série de 2026-08-30 tem 2 mês(es) pendente(s).'
 *
 * Olhado sozinho, o segundo pedaço não passa no teste de PROSA — "série de
 * 2026" não são três palavras — e a data ISO e o plural saíam ilesos. A
 * frase que o usuário lê é a soma, então é a soma que precisa ser varrida.
 *
 * A junção é por ADJACÊNCIA: dois literais separados apenas por espaço e um
 * `+`. `'abc' + variavel + 'def'` continua sendo dois, porque ali entra
 * conteúdo que não é texto escrito.
 */
export function literais(fonte: string): Literal[] {
  const re = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
  const brutos: { cru: string; inicio: number; fim: number }[] = [];

  for (let m = re.exec(fonte); m; m = re.exec(fonte)) {
    brutos.push({
      cru: m[1] ?? m[2] ?? m[3] ?? '',
      inicio: m.index,
      fim: m.index + m[0].length,
    });
  }

  const achados: Literal[] = [];
  for (let i = 0; i < brutos.length; i += 1) {
    let cru = brutos[i].cru;
    const inicio = brutos[i].inicio;
    // Enquanto o próximo literal for colado por `+`, ele é a mesma frase.
    // O que houver ENTRE eles que não seja literal — `+ composition.priceAsOf +`
    // — entra como expressão: é valor cru interpolado na frase, exatamente
    // como um `${…}`, e foi assim que uma data ISO escapou da primeira
    // versão desta varredura.
    const expressoesColadas: string[] = [];
    while (i + 1 < brutos.length) {
      const meio = fonte.slice(brutos[i].fim, brutos[i + 1].inicio);
      if (!/^\s*\+[\s\S]*$/.test(meio)) break;
      const entre = meio
        .replace(/^\s*\+\s*/, '')
        .replace(/\+\s*$/, '')
        .trim();
      // Só junta quando o miolo é vazio ou uma expressão simples: um `)` ou
      // uma vírgula significa que a frase acabou e outra coisa começou.
      if (entre && !/^[\w.$[\]()'"\s,]*$/.test(entre)) break;
      if (entre && /[),;]$/.test(entre)) break;
      if (entre) expressoesColadas.push(entre);
      cru += brutos[i + 1].cru;
      i += 1;
    }

    // O VALOR COLADO NO FIM, sem literal depois dele:
    //     `…até o fechamento, em ` + composition.priceAsOf
    // O laço acima não o vê, porque ele só olha para o PRÓXIMO literal — e
    // aqui não há próximo. Foi assim que uma data ISO sobreviveu à primeira
    // versão desta varredura, e só apareceu quando um teste de outra suíte
    // imprimiu a frase montada.
    const cauda = /^\s*\+\s*([A-Za-z_$][\w.$]*(?:\([^)]*\))?)/.exec(
      fonte.slice(brutos[i].fim, brutos[i].fim + 200),
    );
    if (cauda) expressoesColadas.push(cauda[1]);

    achados.push({
      // `${…}` vira marcador: o que interessa no TEXTO é o que foi escrito,
      // não o nome da variável — senão `${conta.currentBalance}` seria
      // acusado de citar campo do contrato.
      texto: cru.replace(/\$\{[^}]*\}/g, '‹›'),
      expressoes: [
        ...[...cru.matchAll(/\$\{([^}]*)\}/g)].map((e) => e[1]),
        ...expressoesColadas,
      ],
      // A linha do PRIMEIRO pedaço: é onde quem for corrigir começa a ler.
      linha: fonte.slice(0, inicio).split('\n').length,
    });
  }

  return achados;
}

/**
 * TODAS as famílias que o literal viola — não a primeira.
 *
 * Parar na primeira faria a guarda pedir uma rodada por defeito: corrigir o
 * camelCase revelaria a data ISO da mesma frase só na execução seguinte.
 * Quem está com o arquivo aberto tem de ver tudo o que aquela frase deve.
 */
export function familiasDe(literal: Literal): string[] {
  const { texto, expressoes } = literal;
  if (!PROSA.test(texto) || SQL.test(texto) || CAMPO_PREFIXO.test(texto)) {
    return [];
  }

  const familias: string[] = [];
  if (CAMEL_CASE.test(texto) || BASIS_ENUM.test(texto)) {
    familias.push('campo do contrato');
  }
  if (JARGAO.test(texto)) familias.push('jargão de manutenção');
  if (PLURAL_PARENTESE.test(texto)) familias.push('plural entre parênteses');
  if (
    DATA_ISO.test(texto) ||
    expressoes.some((e) => pareceData(e) && !FORMATADO.test(e))
  ) {
    familias.push('data ISO');
  }
  // Sem `!FORMATADO` aqui, ao contrário da data: `NUMERO_CRU` casa
  // `.toFixed(`, e nenhum formatador de `pt-br` o contém — a condição seria
  // sempre verdadeira, e condição morta com cara de garantia é o que este
  // projeto já catalogou sete vezes. `dinheiroBr` está em `FORMATADO` pela
  // família da DATA: `dinheiroBr(monthlyTotal)` carrega o radical "month".
  if (DECIMAL_PONTO.test(texto) || expressoes.some((e) => NUMERO_CRU.test(e))) {
    familias.push('decimal com ponto');
  }

  return familias;
}

function varrer(): Ocorrencia[] {
  const achados: Ocorrencia[] = [];

  for (const arquivo of arquivosFonte(join(__dirname, '..', '..'))) {
    const relativo = arquivo.replace(/.*\/src\//, 'src/');
    if (FORA_DA_VARREDURA.includes(relativo)) continue;
    if (relativo.includes('/migrations/')) continue;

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

/** As cinco famílias, sobre literais que parecem frase. */
function varrerFamilias(): Ocorrencia[] {
  const achados: Ocorrencia[] = [];

  for (const arquivo of arquivosFonte(join(__dirname, '..', '..'))) {
    const relativo = arquivo.replace(/.*\/src\//, 'src/');
    if (FORA_DA_VARREDURA.includes(relativo)) continue;
    if (relativo.includes('/migrations/')) continue;

    let limpo = semComentarios(readFileSync(arquivo, 'utf8'));
    for (const inicio of [
      /@Api\w*\s*\(/g,
      /@(Get|Post|Patch|Put|Delete|Controller)\s*\(/g,
      /new Error\s*\(/g,
      /InternalServerErrorException\s*\(/g,
    ]) {
      limpo = semDecoradores(limpo, inicio);
    }

    for (const literal of literais(limpo)) {
      const familias = familiasDe(literal);
      if (familias.length === 0) continue;
      achados.push({
        arquivo: relativo,
        linha: literal.linha,
        trecho: `[${familias.join(' + ')}] ${literal.texto.trim().slice(0, 90)}`,
      });
    }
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
  /**
   * A REGRA QUE ESTA SUÍTE JÁ QUEBROU QUATRO VEZES: varredura que não foi
   * exercitada contra um caso que ela DEVE pegar não prova nada — ela mede o
   * próprio alcance, e volta verde por não ter procurado.
   *
   * Por isso cada família tem um par: um caso plantado que precisa ser
   * REPROVADO, e um caso legítimo vizinho que precisa PASSAR. Sem o segundo,
   * a guarda poderia acusar tudo e continuar "funcionando".
   */
  describe('as cinco famílias — cada uma com o caso que ela deve pegar', () => {
    const frase = (texto: string) => familiasDe(literais(`\`${texto}\``)[0]);

    it('pega nome de campo do contrato, e não pega a palavra comum', () => {
      expect(
        frase('Informe o total de cada nota em noteCosts por pregão'),
      ).toContain('campo do contrato');
      expect(
        frase('Quanto eu aportei, para isso a série a custo basis COST'),
      ).toContain('campo do contrato');
      // Sem camelCase, a mesma frase em português passa.
      expect(
        frase('Informe o total de cada nota de corretagem por pregão'),
      ).toEqual([]);
    });

    it('pega jargão de manutenção, e não pega o nome do botão', () => {
      expect(
        frase('a série só reflete o histórico depois do backfill dela'),
      ).toContain('jargão de manutenção');
      expect(
        frase('a série só reflete o histórico depois de reconstruir'),
      ).toEqual([]);
    });

    it('pega data ISO escrita e interpolada, e não pega a já formatada', () => {
      expect(frase('a série está publicada até 2026-08-27 apenas')).toContain(
        'data ISO',
      );
      expect(frase('o mês de ${month.slice(0, 7)} ainda não fechou')).toContain(
        'data ISO',
      );
      // O conserto não pode ser acusado: senão o único jeito de calar a
      // guarda seria voltar ao ISO.
      expect(frase('o mês de ${mesBr(month)} ainda não fechou hoje')).toEqual(
        [],
      );
      expect(
        frase('publicada até ${dataBr(coveredThrough)} apenas hoje'),
      ).toEqual([]);
      // `candidate` contém "date" e não é data — o limite é de palavra.
      expect(
        frase('compatível com um desdobramento de ${candidate} hoje'),
      ).toEqual([]);
    });

    it('pega plural entre parênteses, e não pega o plural resolvido', () => {
      expect(frase('1 posição(ões) entrou(aram) pelo custo hoje')).toContain(
        'plural entre parênteses',
      );
      expect(
        frase('${contar(n, "posição", "posições")} entrou pelo custo hoje'),
      ).toEqual([]);
    });

    it('pega decimal com ponto, escrito e interpolado, e não pega o formatado', () => {
      // O caso que trouxe esta família: "somando R$ 300.00" num app inteiro
      // em português, ao lado de uma barra escrita "R$ 300,00".
      expect(
        frase('o ganho já desconta os proventos, somando R$ 300.00'),
      ).toContain('decimal com ponto');
      expect(
        frase('o ganho já desconta os proventos, somando ${total.toFixed(2)}'),
      ).toContain('decimal com ponto');
      // O conserto não pode ser acusado: senão o único jeito de calar a
      // guarda seria voltar ao ponto.
      expect(
        frase('o ganho já desconta os proventos, somando ${dinheiroBr(total)}'),
      ).toEqual([]);
      // Nem tudo que leva vírgula é dinheiro: a razão do preço médio sofre
      // da mesma doença e tem o formatador geral.
      expect(
        frase('o preço médio está ${decimalBr(ratio)}x a cotação de hoje'),
      ).toEqual([]);
      // E o conserto do dinheiro não pode cair na família da DATA:
      // `dinheiroBr(monthlyTotal)` carrega o radical "month", e sem
      // `dinheiroBr` em FORMATADO ele seria acusado de data ISO.
      expect(
        frase('o mês fechou com ${dinheiroBr(monthlyTotal)} de entrada'),
      ).toEqual([]);
    });

    it('decimal: não acusa inteiro, nem milhar pt-BR, nem exemplo de entrada', () => {
      // Inteiro não tem separador decimal, e `contar` já cuida do plural.
      expect(frase('foram lidas 10000 linhas do arquivo enviado')).toEqual([]);
      expect(frase('o arquivo passa de 2 MB e foi recusado hoje')).toEqual([]);
      // Aqui o ponto JÁ é o separador de milhar correto.
      expect(frase('a conta tem saldo de R$ 1.234,56 e não pode sair')).toEqual(
        [],
      );
      // A frase ensina o que DIGITAR no campo, e o campo aceita ponto —
      // trocar por vírgula ali ensinaria o formato errado.
      expect(
        frase('amount deve ser um valor monetário válido, ex: "123.45"'),
      ).toEqual([]);
    });

    it('não acusa SQL, log interno nem mensagem prefixada pelo campo', () => {
      // SQL é a linguagem do banco.
      expect(
        frase('CASE WHEN "type" = ? THEN "closingDay" IS NOT NULL END'),
      ).toEqual([]);
      // O front corta o prefixo e mostra só a regra — conferido em
      // `core/http/api-errors.ts` do aloca-web.
      expect(
        frase('initialBalance deve ser um valor monetário válido aqui'),
      ).toEqual([]);
    });

    it('a varredura das famílias lê o código todo', () => {
      // Mesmo controle da varredura de rota: uma que lê pouco passa por
      // vazia.
      const arquivos = [...arquivosFonte(join(__dirname, '..', '..'))];
      expect(arquivos.length).toBeGreaterThan(100);
    });
  });

  it('não usa vocabulário de contrato, jargão, data ISO nem plural entre parênteses', () => {
    const achados = varrerFamilias();

    expect(achados.map((a) => `${a.arquivo}:${a.linha}  ${a.trecho}`)).toEqual(
      [],
    );
  });
});
