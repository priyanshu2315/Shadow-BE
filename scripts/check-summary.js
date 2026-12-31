// Sends a short invented meeting to the AI service and prints the summary. Nothing is saved.
// Usage: npm run summary:check
import { env } from "../src/config/env.js";
import { isConfigured } from "../src/config/groq.js";
import { summarize } from "../src/services/summary-ai.service.js";

const sentences = [
  "Good morning everyone. Today we talk about the release of the mobile app.",
  "The login page is ready, but the payment page still has two bugs.",
  "Meera will fix the payment bugs by Friday.",
  "Then we agree to release on Monday, not this week.",
  "Alex, can you please prepare the release notes?",
  "Yes, I will send them tomorrow. Thank you, bye.",
];

if (!isConfigured) {
  console.error("GROQ_API_KEY is not set. Add it to .env.");
  process.exitCode = 1;
} else {
  try {
    const summary = await summarize({ sentences, names: ["Alex"] });
    console.log(`The key works. Model: ${env.GROQ_MODEL}\n`);
    console.log(JSON.stringify(summary, null, 2));
  } catch (error) {
    console.error(`${error.code ?? error.name}: ${error.message}`);
    process.exitCode = 1;
  }
}
