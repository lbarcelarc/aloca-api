/**
 * Decide se a documentação interativa (`/api/docs`) é exposta.
 *
 * O default em produção é FECHADO: expor a superfície da API é um ato
 * deliberado de configuração, não algo que acontece por omissão. Fora de
 * produção o default é aberto, porque documentação local não tem custo.
 *
 * Só a string exata `'true'` abre — `'1'`, `'yes'` e afins não valem, para
 * não abrir por variação de digitação em painel de deploy.
 *
 * SITUAÇÃO TEMPORÁRIA (ver seção Deploy do CLAUDE.md): hoje o Swagger fica
 * ligado em produção porque é o que permite cadastrar a carteira real sem
 * front-end. Assim que o `aloca-web` cobrir o cadastro, o certo é apagar a
 * variável no Render — o default fechado volta a valer sozinho.
 */
export function isSwaggerEnabled(
  rawFlag: string | undefined,
  nodeEnv: string | undefined,
): boolean {
  if (rawFlag !== undefined && rawFlag !== '') return rawFlag === 'true';
  return nodeEnv !== 'production';
}
