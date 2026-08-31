import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { conflict, semCampo } from '../http/conflict';

/**
 * TODO 409 DIZ QUAL CAMPO ERROU — e a guarda cobra a AUSÊNCIA.
 *
 * ---
 * O QUE ELA PROTEGE
 *
 * O `aloca-web` precisa saber em qual controle pendurar a mensagem de um
 * 409. Antes ele adivinhava pela redação (`message.includes('saldo
 * inicial')`), que é a dependência que já falhou duas vezes nesta base. Com
 * `field` no corpo, a adivinhação some — desde que o campo esteja LÁ.
 *
 * ---
 * POR QUE COBRAR AUSÊNCIA, E NÃO VALOR ERRADO
 *
 * Valor errado quebra um teste do endpoint. Ausência não quebra nada: a
 * resposta continua 409, a mensagem continua certa, e o front cai no balde
 * genérico — o erro aparece solto no topo do formulário em vez de sob o
 * campo. Ninguém percebe até alguém reclamar.
 *
 * É o mesmo furo da `figure-guard`: ela recusava o idioma escrito ERRADO, e
 * o que a produção mostrou foram três slots que não escreviam idioma NENHUM.
 * O remédio ali foi cobrar a ausência; é o mesmo aqui.
 *
 * ---
 * COMO
 *
 * O parâmetro `field` de `conflict()` é OBRIGATÓRIO, então esquecer não
 * compila. O que o compilador NÃO vê é o desvio: alguém escrever
 * `new ConflictException('...')` direto e produzir um 409 sem campo
 * nenhum. É esse buraco que esta varredura fecha.
 *
 * E os 409 legitimamente sem campo entram por `semCampo(motivo)`, com o
 * motivo numa união fechada — lista nomeada, não silêncio. `null` escrito à
 * mão também é recusado aqui: ele é indistinguível de esquecimento na
 * leitura, que é justamente a diferença que a convenção existe para marcar.
 */

/** Onde `new ConflictException` é o próprio trabalho do arquivo. */
const PODE_INSTANCIAR_DIRETO = ['src/common/http/conflict.ts'];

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

function semComentarios(fonte: string): string {
  const semBloco = fonte.replace(/\/\*[\s\S]*?\*\//g, (m) =>
    '\n'.repeat((m.match(/\n/g) ?? []).length),
  );
  return semBloco.replace(/\/\/[^\n]*/g, '');
}

interface Ocorrencia {
  arquivo: string;
  linha: number;
  motivo: string;
}

function raiz(): string {
  return join(__dirname, '..', '..');
}

/** 409 criado por fora do helper — o desvio que o compilador não vê. */
export function conflitosSemCampo(): Ocorrencia[] {
  const achados: Ocorrencia[] = [];

  for (const arquivo of arquivosFonte(raiz())) {
    const relativo = arquivo.replace(/.*\/src\//, 'src/');
    if (PODE_INSTANCIAR_DIRETO.includes(relativo)) continue;

    const limpo = semComentarios(readFileSync(arquivo, 'utf8'));
    limpo.split('\n').forEach((linha, indice) => {
      if (/new\s+ConflictException\s*\(/.test(linha)) {
        achados.push({
          arquivo: relativo,
          linha: indice + 1,
          motivo:
            'cria o 409 sem passar por `conflict()`, então a resposta sai ' +
            'sem `field` e o front não sabe onde pendurar a mensagem',
        });
      }
      // `conflict(msg, null)` é o esquecimento disfarçado de decisão.
      if (/\bconflict\s*\([^)]*,\s*null\s*\)/.test(linha)) {
        achados.push({
          arquivo: relativo,
          linha: indice + 1,
          motivo:
            '`null` escrito à mão: use `semCampo(motivo)`, que nomeia por ' +
            'que não há campo culpado',
        });
      }
    });
  }

  return achados;
}

/**
 * Os motivos declarados na união `MotivoSemCampo`, lidos do fonte.
 *
 * Lido, e não copiado: uma lista repetida aqui seria uma terceira cópia da
 * mesma decisão, e a que desatualiza primeiro é sempre a do teste.
 */
export function motivosDeclarados(): string[] {
  const fonte = readFileSync(
    join(raiz(), 'common', 'http', 'conflict.ts'),
    'utf8',
  );
  const uniao = /export type MotivoSemCampo =([\s\S]*?);/.exec(fonte);
  if (!uniao) throw new Error('União `MotivoSemCampo` não encontrada.');
  return [...semComentarios(uniao[1]).matchAll(/'([^']+)'/g)]
    .map((m) => m[1])
    .sort();
}

/** Os motivos de `semCampo(...)` realmente usados na base. */
export function motivosEmUso(): string[] {
  const usados = new Set<string>();

  for (const arquivo of arquivosFonte(raiz())) {
    const limpo = semComentarios(readFileSync(arquivo, 'utf8'));
    for (const m of limpo.matchAll(/semCampo\(\s*'([^']+)'\s*\)/g)) {
      usados.add(m[1]);
    }
  }

  return [...usados].sort();
}

describe('todo 409 diz qual campo errou', () => {
  it('nenhum 409 é criado por fora de `conflict()`', () => {
    // A mensagem lista arquivo, linha e o PORQUÊ: quem quebrar isto precisa
    // saber o que fazer, não só que quebrou.
    expect(
      conflitosSemCampo().map((o) => `${o.arquivo}:${o.linha}  ${o.motivo}`),
    ).toEqual([]);
  });

  /**
   * A varredura precisa reprovar um caso que ela DEVE pegar, senão ela mede
   * o próprio alcance e não o código. Aqui isso é feito sobre um trecho de
   * fonte, e não sobre o repositório, para não depender de plantar defeito
   * em arquivo de verdade.
   */
  it('reconhece o desvio quando ele existe — a varredura não é vazia', () => {
    const detecta = (linha: string) =>
      /new\s+ConflictException\s*\(/.test(linha) ||
      /\bconflict\s*\([^)]*,\s*null\s*\)/.test(linha);

    expect(detecta("throw new ConflictException('já existe');")).toBe(true);
    expect(detecta('throw new ConflictException({ message });')).toBe(true);
    expect(detecta("throw conflict('já existe', null);")).toBe(true);

    // E não pode acusar o uso correto, senão o único jeito de calá-la seria
    // voltar ao 409 sem campo.
    expect(detecta("throw conflict('já existe', 'name');")).toBe(false);
    expect(
      detecta("throw conflict('tem histórico', semCampo('tem-historico'));"),
    ).toBe(false);
  });

  /**
   * A LISTA NÃO PODE APODRECER. Motivo que ninguém mais usa vira documento
   * de uma decisão que não existe, e o próximo leitor supõe que o caso
   * ainda está de pé.
   */
  it('todo motivo declarado está em uso, e todo motivo em uso é declarado', () => {
    // A união é lida do FONTE, não copiada para cá. Uma terceira cópia da
    // lista seria mais uma coisa a desatualizar — e foi assim que este
    // próprio teste passou verde com um motivo morto na união, na primeira
    // versão que escrevi.
    expect(motivosEmUso()).toEqual(motivosDeclarados());
  });

  it('o corpo sai completo, com `field` ao lado do que já existia', () => {
    // Passar objeto ao Nest SUBSTITUI a resposta: sem montar o corpo
    // inteiro, `error` e `statusCode` sumiriam de todo 409 da API.
    expect(
      conflict('Já existe uma conta com esse nome', 'name').getResponse(),
    ).toEqual({
      message: 'Já existe uma conta com esse nome',
      error: 'Conflict',
      statusCode: 409,
      field: 'name',
    });
  });

  it('sem campo culpado, `field` é null — e não um campo inventado', () => {
    // Apontar 'name' num DELETE poria o erro sobre um input correto, que é
    // pior do que não apontar nada.
    expect(
      conflict('tem histórico', semCampo('tem-historico')).getResponse(),
    ).toEqual({
      message: 'tem histórico',
      error: 'Conflict',
      statusCode: 409,
      field: null,
    });
  });
});
