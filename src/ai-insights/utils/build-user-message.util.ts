import {
  AI_INSIGHTS_USER_MESSAGE_PREFIX,
  AI_INSIGHTS_USER_MESSAGE_SUFFIX,
} from '../prompts/system-prompt';
import { AiInsightsData } from '../ai-insights.types';

/** Monta a mensagem de usuário enviada ao LLM — só os dados já calculados, em JSON. */
export function buildUserMessage(data: AiInsightsData): string {
  return (
    AI_INSIGHTS_USER_MESSAGE_PREFIX +
    JSON.stringify(data, null, 2) +
    AI_INSIGHTS_USER_MESSAGE_SUFFIX
  );
}
