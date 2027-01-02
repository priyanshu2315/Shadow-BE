import "./groq-env.js";
import assert from "node:assert/strict";
import { after, afterEach, mock, test } from "node:test";
import { countTokens } from "../src/config/groq.js";
import { closeByUser } from "../src/services/call-outcome.service.js";
import { runChange } from "../src/services/change.service.js";
import { summarize, toBlocks, toLines } from "../src/services/summary-ai.service.js";
import { generate } from "../src/services/summary.service.js";
import { isAvailable } from "../src/services/transcriber.service.js";
import { createTokenBudget } from "../src/utils/token-budget.js";
import { AGENT_TOKEN } from "./fake-bridge.js";
import { createUser, prisma, stop } from "./helpers.js";

after(stop);

const ANSWER = {
  overview: "The team planned the release.",
  topics: [{ title: "Payment page", details: ["Rahul said that the payment page has two bugs."] }],
  speakers: [{ name: "rahul sharma", points: ["Explained the bugs."] }, { name: "Somebody else", points: ["Was never there."] }],
  decisions: ["Release on Monday"],
  actionItems: [{ text: "Fix the payment bugs", owner: "Meera", dueDate: "Friday" }, { text: "Write notes", owner: null, dueDate: null }],
  mentions: [],
};
const SENTENCES = [
  ["Meera", "Good morning, today we talk about the release of the app."],
  ["Rahul Sharma", "The payment page still has two bugs that Meera fixes by Friday."],
  ["Rahul Sharma", "Then we agree to release on Monday, not this week."],
].map(([speaker, text]) => ({ speaker, text }));

const realFetch = globalThis.fetch;
const requests = [];
// `replies`: one per request, the last one is repeated.
function answerWith(...replies) {
  requests.length = 0;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith("https://api.groq.com/")) return realFetch(url, options);
    requests.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    const { status = 200, headers, json } = replies[Math.min(requests.length, replies.length) - 1];
    return Response.json(json ?? { choices: [{ message: { content: JSON.stringify(ANSWER) } }], usage: { total_tokens: 900 } }, { status, headers });
  };
}
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

test("the budget never lets more tokens through than the limit of a minute", async () => {
  let time = 0;
  const waits = [];
  const wait = async (ms) => { waits.push(ms); time += ms; };
  const budget = createTokenBudget(8000, { now: () => time, wait });
  const first = await budget.take(5000);
  time = 10_000;
  await budget.take(3000);
  assert.deepEqual(waits, []);
  await budget.take(5000);
  assert.deepEqual(waits, [50_000]);
  // The real size was smaller than expected.
  first.tokens = 0;
  time = 200_000;
  (await budget.take(8000)).tokens = 2000;
  await budget.take(6000);
  assert.equal(waits.length, 1);
  // More than the limit can never fit, so it must not wait forever.
  await budget.take(20_000);
  assert.equal(waits.length, 2);
});

test("a text is divided without losing anything", () => {
  const lines = Array.from({ length: 100 }, (_, i) => `Sentence number ${i} of the meeting.`);
  const blocks = toBlocks(lines, 100);
  assert.ok(blocks.length > 5);
  for (const block of blocks) assert.ok(block.length <= 400);
  assert.equal(blocks.join("\n"), lines.join("\n"));
  assert.equal(toBlocks(["x".repeat(1000)], 100).join(""), "x".repeat(1000));
  // Hindi needs more tokens for the same number of letters.
  const hindi = toBlocks([`Meera: ${"नमस्ते ".repeat(200)}`], 100, ["Meera"]);
  for (const block of hindi) {
    assert.ok(countTokens(block) <= 100);
    assert.ok(block.startsWith("Meera: "));
  }
  assert.equal(hindi.map((block) => block.slice(7)).join(""), "नमस्ते ".repeat(200));
});

test("the text names everybody once per turn", () => {
  assert.deepEqual(toLines([...SENTENCES, { speaker: null, text: "Yes." }, { speaker: null, text: "Bye." }]), [
    `Meera: ${SENTENCES[0].text}`, `Rahul Sharma: ${SENTENCES[1].text} ${SENTENCES[2].text}`, "Yes.", "Bye.",
  ]);
});

test("a long call is summarised in parts that are combined", async () => {
  const kinds = [];
  let steps = 0;
  const ask = async ({ instructions, text }) => {
    kinds.push(/one part of/.test(instructions) ? "part" : /notes about the parts/.test(instructions) ? "combine" : "whole");
    assert.ok(text.length <= 1200);
    const own = [{ title: `Topic ${kinds.length}`, details: ["A detail."] }, ...ANSWER.topics];
    const points = [`Point ${kinds.length}`];
    return { ...ANSWER, overview: `Notes ${kinds.length}`, topics: own, speakers: [{ name: "Rahul Sharma", points }, ANSWER.speakers[1]] };
  };
  const options = { ask, maxTokens: 300, onStep: async () => { steps += 1; } };
  await summarize({ sentences: SENTENCES }, options);
  assert.deepEqual(kinds, ["whole"]);

  kinds.length = steps = 0;
  const summary = await summarize({ sentences: Array(20).fill(SENTENCES).flat() }, options);
  assert.equal(kinds[0], "part");
  assert.equal(kinds.at(-1), "combine");
  assert.equal(summary.overview, `Notes ${kinds.length}`);
  assert.equal(steps, kinds.length);
  // The details of every part stay. The same topic or person appears once.
  const parts = kinds.filter((kind) => kind === "part").length;
  assert.ok(parts > 2);
  assert.equal(summary.topics.length, parts + 1);
  assert.deepEqual(summary.discussionPoints, summary.topics.map(({ title }) => title));
  assert.deepEqual(summary.speakers, [{ name: "Rahul Sharma", points: Array.from({ length: parts }, (_, i) => `Point ${i + 1}`) }]);
  await assert.rejects(summarize({ sentences: [{ speaker: "Meera", text: "Hello. Bye." }] }, options), { code: "INSUFFICIENT_CONTENT" });
});

test("notes that cannot be made shorter are joined instead of asking forever", async () => {
  let count = 0;
  const ask = async () => { count += 1; return { ...ANSWER, overview: "Long. ".repeat(300) }; };
  const summary = await summarize({ sentences: Array(20).fill(SENTENCES).flat() }, { ask, maxTokens: 300 });
  assert.ok(count < 20);
  assert.ok(summary.decisions.length > 1);
});

async function createEndedCall(sentences, settings) {
  const user = await createUser({ connected: false });
  await prisma.simulationState.update({ where: { userId: user.id }, data: { clockOffsetMs: 0n } });
  await user.api("PATCH", "/users/me", { mentionNames: ["Priyanshu", "Preyanshu"] });
  await user.api("PUT", "/bridge/connection", { agentToken: AGENT_TOKEN });
  const tomorrow = new Date(Date.now() + 129_600_000).toISOString().slice(0, 10);
  const schedule = await user.create({ startDate: tomorrow, meetingUrl: "https://bridge.example.com/room?roomId=abcdabcd" });
  const { id } = schedule.nextCall;
  const start = Date.now() - 600_000;
  await prisma.call.update({
    where: { id },
    data: { startAt: new Date(start), joinedAt: new Date(start), status: "COMPLETED", summaryEnabled: true, summaryStatus: "PENDING", leftAt: new Date(), ...settings },
  });
  await prisma.transcriptPart.createMany({
    data: sentences.map((sentence, i) => ({ callId: id, ...sentence, startedAt: new Date(start + i * 5000), endedAt: new Date(start + i * 5000 + 4000) })),
  });
  return { user, id };
}

test("the text becomes a summary that its owner can read", async () => {
  const { user, id } = await createEndedCall(SENTENCES);
  answerWith({});
  await generate(id);
  const [{ url, headers, body }] = requests;
  assert.equal(requests.length, 1);
  assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
  assert.equal(headers.authorization, "Bearer test-key");
  assert.equal(body.messages[1].content, toLines(SENTENCES).join("\n"));
  assert.match(body.messages[0].content, /Priyanshu/);
  // Only the text and the names leave the server.
  assert.ok(![user.email, id, "Daily standup", "bridge.example.com"].some((value) => JSON.stringify(body).includes(value)));

  const summary = await user.api("GET", `/summaries/${id}`);
  assert.equal(summary.status, "READY");
  assert.equal(summary.content.overview, ANSWER.overview);
  assert.deepEqual(summary.content.topics, ANSWER.topics);
  // Written as Bridge shows the name, and nobody who did not speak.
  assert.deepEqual(summary.content.speakers, [{ name: "Rahul Sharma", points: ["Explained the bugs."] }]);
  assert.equal(summary.content.isSimulated, false);
  assert.deepEqual(summary.content.actionItems[1], { text: "Write notes", owner: "Unassigned", dueDate: "No deadline stated" });
});

test("a call that ended without a summary can still get one from its text", async () => {
  const { user, id } = await createEndedCall(SENTENCES, { summaryEnabled: false, summaryStatus: "OFF", connectedSeconds: 135 });
  assert.ok((await user.api("GET", `/calls/${id}`)).allowedActions.includes("CREATE_SUMMARY"));
  const stranger = await createUser({ connected: false });
  await stranger.api("POST", `/summaries/${id}`, undefined, 404);
  if (!isAvailable()) return;

  assert.equal((await user.api("POST", `/summaries/${id}`, undefined, 202)).status, "PENDING");
  await user.api("POST", `/summaries/${id}`, undefined, 409);
  answerWith({});
  await generate(id);
  assert.equal((await user.api("GET", `/summaries/${id}`)).content.overview, ANSWER.overview);

  const silent = await createEndedCall([], { summaryEnabled: false, summaryStatus: "OFF", connectedSeconds: 135 });
  await silent.user.api("POST", `/summaries/${silent.id}`, undefined, 409);
  assert.equal((await silent.user.api("GET", `/summaries/${silent.id}`)).status, "OFF");
});

test("a call with almost no text has no summary, and nothing is sent", async () => {
  const { user, id } = await createEndedCall([{ text: "Hello?" }]);
  answerWith({});
  await generate(id);
  assert.equal(requests.length, 0);
  const summary = await user.api("GET", `/summaries/${id}`);
  assert.deepEqual([summary.status, summary.reason], ["UNAVAILABLE", "INSUFFICIENT_CONTENT"]);
});

test("problems of the AI service: waits, explains, and never logs the text", async () => {
  const { user, id } = await createEndedCall(SENTENCES);
  const lines = [];
  mock.method(console, "log", (line) => lines.push(line));
  mock.method(console, "error", (line) => lines.push(line));
  const read = async () => {
    const { status, reason, canRetry } = await user.api("GET", `/summaries/${id}`);
    return [status, reason, canRetry];
  };
  const echo = { error: { code: "problem", message: SENTENCES[1].text, failed_generation: SENTENCES[1].text } };

  answerWith({ status: 401, json: echo });
  await generate(id);
  assert.deepEqual(await read(), ["FAILED", "AI_KEY_REFUSED", true]);
  assert.equal(requests.length, 1);

  await user.api("POST", `/summaries/${id}/retry`, undefined, 202);
  answerWith({ status: 429, headers: { "retry-after": "7200" }, json: echo });
  await generate(id);
  assert.deepEqual(await read(), ["FAILED", "AI_LIMIT_REACHED", true]);

  await user.api("POST", `/summaries/${id}/retry`, undefined, 202);
  answerWith({ status: 429, headers: { "retry-after": "1" }, json: echo }, {});
  await generate(id);
  assert.equal(requests.length, 2);
  assert.equal((await read())[0], "READY");
  assert.ok(!lines.join("\n").includes("payment page"));
  assert.ok(!lines.join("\n").includes("test-key"));
});

test("the end of a live call asks for a summary only when it is wanted", { skip: !isAvailable() && "Needs the speech model" }, async () => {
  for (const [summaryEnabled, expected] of [[true, "PENDING"], [false, "OFF"]]) {
    const { user, id } = await createEndedCall(SENTENCES, { status: "IN_PROGRESS", summaryEnabled, summaryStatus: summaryEnabled ? "PENDING" : "OFF" });
    await prisma.callConnection.create({ data: { callId: id, connectedAt: new Date(Date.now() - 300_000) } });
    const call = await prisma.call.findUnique({ where: { id }, include: { schedule: true } });
    await runChange(user.id, new Date(), (db, changes) => closeByUser(call, { reason: "USER_LEFT", now: new Date() }, changes, db));
    assert.equal((await prisma.call.findUnique({ where: { id } })).summaryStatus, expected);
    assert.deepEqual((await user.api("GET", "/bridge/config")).capabilities.summary, { available: true, reason: null });
  }
});
