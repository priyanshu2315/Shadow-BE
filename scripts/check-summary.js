// Sends a short invented meeting to the AI service and prints the summary. Nothing is saved.
// Usage: npm run summary:check
import { env } from "../src/config/env.js";
import { isConfigured } from "../src/config/groq.js";
import { summarize } from "../src/services/summary-ai.service.js";

const sentences = [
  ["Meera", "Good morning everyone. Aaj hum mobile app ke release ke baare mein baat karenge."],
  ["Rahul", "Login page ready hai, but the payment page still has two bugs."],
  ["Rahul", "Ek bug refund screen par hai, and the other one shows a wrong total."],
  ["Meera", "मैं दोनों बग शुक्रवार तक ठीक कर दूँगी।"],
  ["Rahul", "Then let us release on Monday, not this week. Kya sab agree karte hain?"],
  ["Meera", "Haan, Monday theek hai. Alex, can you please prepare the release notes?"],
  ["Alex", "Yes, I will send them tomorrow. Thank you, bye."],
].map(([speaker, text]) => ({ speaker, text }));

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
