#!/usr/bin/env node
// Demo script of the Sprint 2 demo (docs/backlog/sprint-02.md section 4, D7): opens an Exercise incident through the real
// `operations` API and starts a seeded simulator run through the simulator control API.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ApiError,
  c2Url,
  changeCoverageSettings,
  coverageSnapshot,
  degradeAccuracy,
  getRun,
  jump,
  openIncident,
  pauseSearcher,
  resumeSearcher,
  speedBurst,
  startRun,
  stopRun,
  tracks,
} from './client.mjs';

const stateFile = fileURLToPath(new URL('../.last-run.json', import.meta.url));

function usage() {
  console.log(`Usage: sar-demo <command> [options]
  open [--lat 31.7683] [--lon 35.2137] [--name "..."] [--sweep-width 20]
        Open an Exercise incident only, with the sweep width in meters (demo step 1).
  start [--count 40] [--seed 1] [--radius 600] [--model lane-sweep]
        Start a seeded run in the last opened incident (demo step 3). The searchers sweep their own strips in lanes
        spaced by the sweep width of the incident (D9).
  up [--count 40] [--seed 1] [--lat 31.7683] [--lon 35.2137] [--radius 600] [--name "..."] [--sweep-width 20]
        Open an Exercise incident and start a seeded run (demo steps 1 and 3).
  scenario <file> [--name "..."] [--sweep-width 20]
        Open an Exercise incident and start the run described by a scenario file, for example
        tools/demo/scenarios/sprint-07.json (Sprint 7 alerts demo). Add --last to reuse the last opened incident.
  status                 Show the last run.
  pause <n|participationId>   Pause one searcher's uplink (demo step 4); n is the 1-based number in the status.
  resume <n|participationId>  Resume it.
  degrade <n|id> <accuracyM> [seconds]  Degrade one searcher's accuracy (30 m: low-accuracy coverage, 80 m: none; demo step 5).
  burst <n|id> <speedKmh> [seconds]     Speed burst on one searcher (40 km/h: no coverage, flagged; default 10 s).
  jump <n|id> <meters>                  One impossible jump on one searcher (no coverage, flagged).
  sweep-width <meters>                  Change the sweep width of the incident: later coverage is wider (demo step 6).
  coverage               Show the coverage statistics and items of the incident (estimate, FR-610).
  tracks <n|id>          Show the raw track of one searcher with the exclusion statuses (FR-611).
  stop                   Stop the run (checks out its participations).
Environment: SAR_EDGE_URL (default http://localhost:5000), SAR_C2_URL (default http://localhost:5173), SAR_DEV_PRINCIPAL (default controller).`);
}

function option(args, name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
}

const sweepWidthOf = (args) => {
  const value = option(args, 'sweep-width', undefined);
  return value === undefined ? undefined : { sweepWidthM: Number(value) };
};

const remember = (state) => writeFileSync(stateFile, JSON.stringify(state, null, 2));
const recall = () => {
  try {
    return JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    throw new Error('No run yet: start one with "up".');
  }
};

function print(run) {
  const counts = {};
  for (const s of run.searchers) counts[s.state] = (counts[s.state] ?? 0) + 1;
  console.log(`Run ${run.runId}: ${run.state}, ${run.searchers.length} searchers`, counts);
  run.searchers
    .slice(0, 5)
    .forEach((s, i) =>
      console.log(
        `  ${i + 1}. ${s.displayName} ${s.state} buffered=${s.bufferedReports} uploaded=${s.uploaded}`,
      ),
    );
  if (run.searchers.length > 5) console.log(`  ... ${run.searchers.length - 5} more`);
}

function searcherOf(run, ref) {
  if (/^\d+$/.test(ref)) {
    const searcher = run.searchers[Number(ref) - 1];
    if (!searcher) throw new Error(`The run has ${run.searchers.length} searchers.`);
    return searcher.participationId;
  }
  return ref;
}

const [command, ...args] = process.argv.slice(2);
try {
  switch (command) {
    case 'open': {
      const incident = await openIncident(
        option(args, 'name', 'Demo exercise'),
        Number(option(args, 'lat', '31.7683')),
        Number(option(args, 'lon', '35.2137')),
        sweepWidthOf(args),
      );
      remember({
        incidentId: incident.incidentId,
        lat: Number(option(args, 'lat', '31.7683')),
        lon: Number(option(args, 'lon', '35.2137')),
        sweepWidthM: sweepWidthOf(args)?.sweepWidthM,
      });
      console.log(`Incident ${incident.incidentId} (${incident.mode}) opened.`);
      console.log(`\nOpen the C2: ${c2Url}/incidents/${incident.incidentId}`);
      break;
    }
    case 'start': {
      const last = recall();
      const run = await startRun({
        incidentId: last.incidentId,
        count: Number(option(args, 'count', '40')),
        seed: Number(option(args, 'seed', '1')),
        model: option(args, 'model', 'lane-sweep'),
        laneSpacingM: last.sweepWidthM ?? 20,
        area: {
          lat: last.lat ?? 31.7683,
          lon: last.lon ?? 35.2137,
          radiusM: Number(option(args, 'radius', '600')),
        },
      });
      remember({ ...last, runId: run.runId });
      print(run);
      break;
    }
    case 'up': {
      const lat = Number(option(args, 'lat', '31.7683'));
      const lon = Number(option(args, 'lon', '35.2137'));
      const sweep = sweepWidthOf(args);
      const incident = await openIncident(option(args, 'name', 'Demo exercise'), lat, lon, sweep);
      const run = await startRun({
        incidentId: incident.incidentId,
        count: Number(option(args, 'count', '40')),
        seed: Number(option(args, 'seed', '1')),
        model: option(args, 'model', 'lane-sweep'),
        laneSpacingM: sweep?.sweepWidthM ?? 20,
        area: { lat, lon, radiusM: Number(option(args, 'radius', '600')) },
      });
      remember({
        incidentId: incident.incidentId,
        runId: run.runId,
        lat,
        lon,
        sweepWidthM: sweep?.sweepWidthM,
      });
      console.log(`Incident ${incident.incidentId} (${incident.mode}) opened.`);
      print(run);
      console.log(`\nOpen the C2: ${c2Url}/incidents/${incident.incidentId}`);
      break;
    }
    case 'scenario': {
      if (!args[0] || args[0].startsWith('--'))
        throw new Error('scenario needs a scenario file path.');
      const scenario = JSON.parse(readFileSync(args[0], 'utf8'));
      const area = scenario.area ?? { lat: 31.7683, lon: 35.2137, radiusM: 600 };
      const sweep = sweepWidthOf(args);
      let incidentId;
      if (args.includes('--last')) incidentId = recall().incidentId;
      else {
        const incident = await openIncident(
          option(args, 'name', 'Demo exercise'),
          area.lat,
          area.lon,
          sweep,
        );
        incidentId = incident.incidentId;
        console.log(`Incident ${incidentId} (${incident.mode}) opened.`);
      }
      const run = await startRun({
        laneSpacingM: sweep?.sweepWidthM ?? 20,
        ...scenario,
        incidentId,
        area,
      });
      remember({
        incidentId,
        runId: run.runId,
        lat: area.lat,
        lon: area.lon,
        sweepWidthM: sweep?.sweepWidthM,
      });
      print(run);
      console.log(`\nOpen the C2: ${c2Url}/incidents/${incidentId}`);
      break;
    }
    case 'status': {
      print(await getRun(recall().runId));
      break;
    }
    case 'pause':
    case 'resume': {
      const { runId } = recall();
      if (!args[0]) throw new Error(`${command} needs a searcher number or participation id.`);
      const id = searcherOf(await getRun(runId), args[0]);
      print(await (command === 'pause' ? pauseSearcher : resumeSearcher)(runId, id));
      break;
    }
    case 'degrade':
    case 'burst':
    case 'jump': {
      const { runId } = recall();
      if (!args[0] || !args[1]) throw new Error(`${command} needs a searcher and a value.`);
      const id = searcherOf(await getRun(runId), args[0]);
      const value = Number(args[1]);
      const seconds = Number(args[2] ?? 30);
      if (!Number.isFinite(value) || !Number.isFinite(seconds))
        throw new Error(`${command}: the value must be a number.`);
      if (command === 'degrade') await degradeAccuracy(runId, id, value, seconds);
      else if (command === 'burst') await speedBurst(runId, id, value, Number(args[2] ?? 10));
      else await jump(runId, id, value);
      console.log(`${command} ${value} on searcher ${args[0]}: injected.`);
      break;
    }
    case 'sweep-width': {
      const { incidentId } = recall();
      if (!args[0]) throw new Error('sweep-width needs the width in meters.');
      const changed = await changeCoverageSettings(incidentId, { sweepWidthM: Number(args[0]) });
      console.log(
        `Sweep width of the incident is now ${args[0]} m (incident version ${changed.version}).`,
      );
      break;
    }
    case 'coverage': {
      const snapshot = await coverageSnapshot(recall().incidentId);
      const area = snapshot.stats.searchArea;
      console.log(
        `Coverage (an estimate): ${area.coveredPct.toFixed(2)} % of the search area, ${area.lowAccuracySharePct.toFixed(1)} % of it low accuracy; ` +
          `${snapshot.items.length} items, sequence ${snapshot.asOfSeq}, gaps ${snapshot.gaps === undefined ? 'not computed yet' : snapshot.gaps.uncovered === undefined ? 'none (all covered)' : 'present'}.`,
      );
      const widths = {};
      for (const item of snapshot.items)
        widths[item.sweepWidthM] = (widths[item.sweepWidthM] ?? 0) + 1;
      console.log('  items by sweep width (m):', widths);
      break;
    }
    case 'tracks': {
      const { incidentId, runId } = recall();
      const id = searcherOf(await getRun(runId), args[0] ?? '1');
      const result = await tracks(incidentId, [id]);
      const points = result.tracks[0]?.points ?? [];
      const byStatus = {};
      for (const p of points) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
      const bySegment = {};
      for (const p of points)
        if (p.segmentFromPrevious)
          bySegment[p.segmentFromPrevious] = (bySegment[p.segmentFromPrevious] ?? 0) + 1;
      console.log(`Raw track of ${id}: ${points.length} points`, byStatus);
      console.log('  segments:', bySegment);
      break;
    }
    case 'stop': {
      print(await stopRun(recall().runId));
      break;
    }
    default:
      usage();
      process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  console.error(error instanceof ApiError ? `Request failed: ${error.message}` : error.message);
  process.exitCode = 1;
}
