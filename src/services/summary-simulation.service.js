import { formatDate } from "../utils/local-time.js";

// Fictitious summaries for simulation mode. Nothing is sent to an AI service.

const TOPICS = [
  {
    overview: "The team reviewed release progress and agreed on the order of the remaining work.",
    discussionPoints: ["Login page changes are ready for review", "The export job is slow with large files"],
    decisions: ["Release the login page before the export changes"],
    actionItems: [
      { text: "Measure the export job with a large file", owner: "Meera", dueDate: null },
      { text: "Review the login page", owner: null, dueDate: null },
    ],
    mentions: ["Meera was asked about the export job"],
  },
  {
    overview: "The group planned the customer demo and listed what is still missing.",
    discussionPoints: ["The demo account needs sample data", "Two screens still show old labels"],
    decisions: ["Show the mobile view first"],
    actionItems: [{ text: "Prepare sample data for the demo account", owner: "Arjun", dueDate: "Before the demo" }],
    mentions: [],
  },
  {
    overview: "Support requests from the week were discussed and grouped by cause.",
    discussionPoints: ["Most requests are about password resets", "One report is about a wrong invoice date"],
    decisions: [],
    actionItems: [{ text: "Check the invoice date report", owner: "Kabir", dueDate: "Friday" }],
    mentions: ["Kabir was asked to look at invoices"],
  },
  {
    overview: "Everyone shared their status, and one blocked task was reassigned.",
    discussionPoints: ["The staging server was offline in the morning", "Test coverage of the billing module improved"],
    decisions: ["Move the server task to the platform group"],
    actionItems: [{ text: "Write down the steps for restarting staging", owner: "Zoya", dueDate: null }],
    mentions: [],
  },
  {
    overview: "The meeting covered next month's priorities and open hiring questions.",
    discussionPoints: ["Search improvements are the most requested feature", "Interviews start next week"],
    decisions: ["Search improvements become the first priority"],
    actionItems: [{ text: "Draft a plan for search improvements", owner: "Rohan", dueDate: "Next Monday" }],
    mentions: ["Rohan was named as owner of search"],
  },
];

const DAY = 24 * 60 * 60 * 1000;

// Neighbouring dates get different topics, and the same call always gets the same one.
export function summarize(call) {
  const topic = TOPICS[Math.floor(Date.parse(call.localDate) / DAY) % TOPICS.length];
  return { ...topic, overview: `${call.meetingName}, ${formatDate(call.localDate)}: ${topic.overview}`, source: "SIMULATION" };
}
