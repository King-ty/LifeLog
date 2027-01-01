// The packaged command runs the same native rules as the WebAssembly build.
// A bounded batch crosses the engine boundary once, even for long reports.
import { setCalendarEngine } from '../../lib/calendar-engine.ts';
import { setCoverageEngine } from '../../lib/coverage-engine.ts';

import { setReplicaEngine } from '../../lib/replica-engine.ts';
import { setActionEngine } from '../../lib/action-engine.ts';

setReplicaEngine({
  choose: __replicaChoose,
  blob: __replicaBlob,
  window: __replicaWindow,
  restoreKind: __replicaRestoreKind,
  review: __replicaReview,
  archivePage: __replicaArchivePage,
});
setActionEngine(__actionRule);
setCalendarEngine({
  span: __clockSpan,
  weekday: __clockWeekday,
  repeats: __clockRepeats,
  taskVisible: __taskVisible,
  goal: __goalLevel,
  month: __clockMonth,
  overlaps: __clockOverlaps,
  index: __clockIndex,
  choose: __clockChoose,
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
