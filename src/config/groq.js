import { setTimeout as delay } from "node:timers/promises";
import { AppError } from "../utils/app-error.js";
import { createTokenBudget } from "../utils/token-budget.js";
import { env } from "./env.js";
import { logger } from "./logger.js";

// The AI service that writes the summaries. Its error messages can repeat what was sent, so only
// the status and the error code are logged.

const URL = "https://api.groq.com/openai/v1/chat/completions";
const ATTEMPTS = 5;
const TIMEOUT_MS = 90_000;
// The limit per minute is over after a minute. A longer wait means the limit per day.
const LONGEST_WAIT_SECONDS = 300;

export const isConfigured = Boolean(env.GROQ_API_KEY);

// All summaries of this worker share one limit, because they share one key.
const budget = createTokenBudget(env.GROQ_TOKENS_PER_MINUTE);

// About 4.5 English letters or 3 Hindi letters are one token, so this is a little too high on purpose.
export const countTokens = (text) => {
  const other = text.match(/\P{ASCII}/gu)?.length ?? 0;
  return Math.ceil((text.length - other) / 4 + other / 2);
};

const keyRefused = () => new AppError(502, "The AI service refused the API key.", "AI_KEY_REFUSED");
const limitReached = () => new AppError(502, "The limit of the AI service is reached.", "AI_LIMIT_REACHED");

async function send(body) {
  let response;
  try {
    response = await fetch(URL, {
      method: "POST",
      headers: { authorization: `Bearer ${env.GROQ_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: response.status, wait: Number(response.headers.get("retry-after")), json: await response.json() };
  } catch (error) {
    return { status: response?.status ?? 0, wait: 0, json: { error: { code: error.name } } };
  }
}

// Asks for an answer in the given JSON schema and returns the parsed object.
export async function ask({ instructions, text, schema, maxTokens }) {
  const body = {
    model: env.GROQ_MODEL,
    messages: [
      { role: "system", content: instructions },
      { role: "user", content: text },
    ],
    response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } },
    // Thinking also counts as output.
    reasoning_effort: "low",
    max_completion_tokens: maxTokens,
  };
  const size = countTokens(instructions + text + JSON.stringify(schema)) + maxTokens;

  for (let attempt = 1; ; attempt += 1) {
    const entry = await budget.take(size);
    const { status, wait, json } = await send(body);
    if (status === 200) {
      entry.tokens = json.usage?.total_tokens ?? entry.tokens;
      try {
        return JSON.parse(json.choices[0].message.content);
      } catch {
        // An answer that was cut off. Another try is usually complete.
      }
    }
    // A refused request does not count for the limit.
    if ([401, 403, 429].includes(status)) entry.tokens = 0;
    logger.warn("The AI service did not answer as expected", { status, code: json?.error?.code, attempt });
    if (status === 401 || status === 403) throw keyRefused();
    if (status === 429 && wait > LONGEST_WAIT_SECONDS) throw limitReached();
    // 400 can be an answer that did not fit the schema. Other refusals never change.
    const canRetry = [0, 200, 400, 408, 429].includes(status) || status >= 500;
    if (!canRetry || attempt === ATTEMPTS) {
      throw status === 429 ? limitReached() : new AppError(502, "The AI service did not answer.", "AI_UNAVAILABLE");
    }
    await delay(status === 429 ? (wait || 60) * 1000 : 2000 * attempt);
  }
}
