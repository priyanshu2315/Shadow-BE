import { addDays, weekdayOf } from "./local-time.js";

// Lists the local dates of a rule from `from` through `through`, both inclusive.
export function listRuleDates(rule, from, through) {
  if (rule.type === "ONE_TIME") {
    return rule.startDate >= from && rule.startDate <= through ? [rule.startDate] : [];
  }
  const last = rule.untilDate && rule.untilDate < through ? rule.untilDate : through;
  const wanted = new Set(rule.weekdays);
  const dates = [];
  for (let date = from > rule.startDate ? from : rule.startDate; date <= last; date = addDays(date, 1)) {
    if (wanted.has(weekdayOf(date))) dates.push(date);
  }
  return dates;
}
