// The packaged command runs the same native rules as the WebAssembly build.
// A bounded batch crosses the engine boundary once, even for long reports.
import { setCalendarEngine } from '../../lib/calendar-engine.ts';
import { setCoverageEngine } from '../../lib/coverage-engine.ts';

setCalendarEngine({
  utc: __calendarUtc,
  shift: __calendarShift,
  parse: __calendarParse,
  resolve: __calendarWall,
  minutes: __calendarMinutes,
  ahead: __calendarAhead,
  floor: __calendarFloor,
});

setCoverageEngine((intervals, from, now) => {
  __coverageBegin(from);
  const page = [];
  for (const [start, end] of intervals) {
    page.push(start, end);
    if (page.length === 2048) {
      __coverageAppend(page);
      page.length = 0;
    }
  }
  if (page.length) __coverageAppend(page);
  const [totalMs, coveredMs, overlapMs, occupiedMs] = __coverageFinish(now);
  return { totalMs, coveredMs, overlapMs, occupiedMs };
});
