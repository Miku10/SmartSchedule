/* Shared time-grid layout: columns for overlaps + cascade so blocks never collide. */

import { minutesOfDay, parseDate } from "./utils.js";

/**
 * Lay out timed events on a vertical time grid.
 *
 * 1. Overlapping events get side-by-side columns (widths shared per cluster).
 * 2. Heights are proportional to duration with a readable minimum.
 * 3. A per-column cascade pushes later blocks down when a short block was
 *    forced to the minimum height, so text is never covered by the next block
 *    and never clipped inside its own box.
 */
export function layoutDay(instances, {
  hourStart = 6,
  hourEnd = 24,
  hourHeight = 62,
  gap = 2,
} = {}) {
  const dayStartMin = hourStart * 60;
  const dayEndMin = hourEnd * 60;
  const pxPerMin = hourHeight / 60;

  const items = instances
    .filter((ev) => !ev.all_day)
    .map((ev) => {
      const start = parseDate(ev.start_at);
      const end = parseDate(ev.end_at);
      let startMin = minutesOfDay(start);
      let endMin = minutesOfDay(end);
      if (start && end && end.getDate() !== start.getDate()) endMin = 24 * 60;
      startMin = Math.max(dayStartMin, Math.min(dayEndMin - 5, startMin));
      endMin = Math.max(startMin + 5, Math.min(dayEndMin, endMin));
      return { ev, startMin, endMin };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  // Greedy column packing: first column whose last item ends before this starts.
  const columns = [];
  for (const item of items) {
    let placed = false;
    for (const col of columns) {
      if (col.end <= item.startMin) {
        col.end = item.endMin;
        col.items.push(item);
        item.col = col.index;
        placed = true;
        break;
      }
    }
    if (!placed) {
      const col = { index: columns.length, end: item.endMin, items: [item] };
      columns.push(col);
      item.col = col.index;
    }
  }

  // Share width only inside a cluster of mutually overlapping events.
  const clusters = [];
  for (const item of items) {
    const cluster = clusters.find((c) => c.end > item.startMin);
    if (cluster) {
      cluster.items.push(item);
      cluster.end = Math.max(cluster.end, item.endMin);
    } else {
      clusters.push({ items: [item], end: item.endMin });
    }
  }
  for (const cluster of clusters) {
    const cols = Math.max(...cluster.items.map((i) => i.col)) + 1;
    for (const item of cluster.items) {
      item.width = 100 / cols;
      item.left = item.col * item.width;
    }
  }

  // Height from duration, snapped up to the minimum size each text tier needs:
  //   mini    (<= 26px): time + title on one line   -> 22px
  //   compact (<  46px): time line + title line      -> 40px
  //   normal            : time + title + meta        -> natural
  const MINI = 26;
  const COMPACT = 44;
  for (const item of items) {
    const natural = (item.endMin - item.startMin) * pxPerMin - gap;
    let height = natural;
    if (height < MINI) height = MINI;
    else if (height < COMPACT) height = COMPACT;
    item.height = Math.round(height * 100) / 100;
    item.natural = Math.round(natural * 100) / 100;
    item.top = Math.round((item.startMin - dayStartMin) * pxPerMin * 100) / 100;
    item.expanded = natural < height;
  }

  // Resolve remaining collisions globally: a block that grew (or that starts
  // inside an earlier block's box) is pushed below it, regardless of column.
  const ordered = [...items].sort((a, b) => a.top - b.top || b.height - a.height);
  const placed = [];
  for (const item of ordered) {
    let moved = true;
    let guard = 0;
    while (moved && guard < 200) {
      moved = false;
      guard += 1;
      for (const other of placed) {
        const overlapsX = item.left < other.left + other.width - 0.01 && item.left + item.width > other.left + 0.01;
        const overlapsY = item.top < other.top + other.height && item.top + item.height > other.top;
        if (overlapsX && overlapsY) {
          item.top = Math.round((other.top + other.height + gap) * 100) / 100;
          item.pushed = true;
          moved = true;
        }
      }
    }
    placed.push(item);
  }

  const contentHeight = items.length
    ? Math.max((hourEnd - hourStart) * hourHeight, ...items.map((i) => i.top + i.height + gap))
    : (hourEnd - hourStart) * hourHeight;

  return { items, hourHeight, hourStart, hourEnd, contentHeight };
}
