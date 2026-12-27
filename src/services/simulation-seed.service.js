import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import * as simulationRepository from "../repositories/simulation.repository.js";
import { fillLinkPattern } from "../utils/link-pattern.js";
import { addDays, localDateOf, resolveCallTimes, weekdayOf } from "../utils/local-time.js";
import * as bridgeConnectionService from "./bridge-connection.service.js";
import { TEST_PASSWORDS } from "./bridge-simulation.service.js";
import * as clockService from "./clock.service.js";
import * as scheduleChangeService from "./schedule-change.service.js";
import * as scheduleService from "./schedule.service.js";

const TIMEZONE = "Asia/Kolkata";
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
const link = (code) => fillLinkPattern(env.BRIDGE_MEETING_LINKS[0], code);

// Fills an empty account with fictitious data. The past calls are produced by the real
// call engine: the clock starts three days back and moves to today.
export async function seedDemo(user, moveClock) {
  const today = localDateOf(new Date(), TIMEZONE);
  const at = (localDate, time) =>
    resolveCallTimes({ localDate, startTime: time, endTime: time, timezone: TIMEZONE }).startAt;
  const create = (input) =>
    scheduleService.create(user, {
      requestId: randomUUID(),
      timezone: TIMEZONE,
      type: "RECURRING",
      linkMode: "SAME_LINK",
      microphone: false,
      camera: false,
      summaryEnabled: true,
      ...input,
    });

  await clockService.set(user.id, at(addDays(today, -3), "00:01"));
  await bridgeConnectionService.save(user, { identifier: "demo.user@bridge.test", password: TEST_PASSWORDS.valid });

  await create({
    meetingName: "Design review",
    startDate: addDays(today, -3),
    untilDate: addDays(today, -1),
    weekdays: EVERY_DAY,
    startTime: "16:00",
    endTime: "16:30",
    meetingUrl: link("design-review"),
  });
  await moveClock(user.id, at(addDays(today, -2), "12:00"));
  await simulationRepository.update(user.id, { admission: "DENY" });
  await moveClock(user.id, at(addDays(today, -1), "12:00"));
  await simulationRepository.update(user.id, { admission: "AUTO" });
  await moveClock(user.id, new Date());

  const tomorrow = addDays(today, 1);
  await create({
    meetingName: "Daily standup",
    startDate: tomorrow,
    weekdays: [1, 2, 3, 4, 5],
    startTime: "10:00",
    endTime: "10:30",
    meetingUrl: link("daily-standup"),
  });
  const SATURDAY = 6;
  await create({
    meetingName: "Saturday town hall",
    startDate: addDays(tomorrow, (SATURDAY - weekdayOf(tomorrow) + 7) % 7),
    weekdays: [SATURDAY],
    startTime: "09:45",
    endTime: "10:35",
    linkMode: "NEW_LINK_EACH_CALL",
    meetingUrl: link("town-hall-first"),
  });
  const { schedule } = await create({
    meetingName: "Project sync",
    startDate: tomorrow,
    weekdays: [2, 4],
    startTime: "15:00",
    endTime: "15:45",
    meetingUrl: link("project-sync"),
    summaryEnabled: false,
  });
  await scheduleChangeService.pause(user, schedule.id);
}
