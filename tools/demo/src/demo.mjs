#!/usr/bin/env node
// Demo script of the Sprint 2 demo (docs/backlog/sprint-02.md section 4, D7): opens an Exercise incident through the real
// `operations` API and starts a seeded simulator run through the simulator control API.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ApiError,
  c2Url,
  getRun,
  openIncident,
  pauseSearcher,
  resumeSearcher,
  startRun,
  stopRun,
} from './client.mjs';

const stateFile = fileURLToPath(new URL('../.last-run.json', import.meta.url));

function usage() {
  console.log(`Usage: sar-demo <command> [options]
  open [--lat 31.7683] [--lon 35.2137] [--name "..."]
        Open an Exercise incident only (demo step 1).
  start [--count 40] [--seed 1] [--radius 600]
        Start a seeded run in the last opened incident (demo step 3).
  up [--count 40] [--seed 1] [--lat 31.7683] [--lon 35.2137] [--radius 600] [--name "..."]
        Open an Exercise incident and start a seeded run (demo steps 1 and 3).
  status                 Show the last run.
  pause <n|participationId>   Pause one searcher's uplink (demo step 4); n is the 1-based number in the status.
  resume <n|participationId>  Resume it.
  stop                   Stop the run (checks out its participations).
Environment: SAR_EDGE_URL (default http://localhost:5000), SAR_C2_URL (default http://localhost:5173), SAR_DEV_PRINCIPAL (default controller).`);
}

function option(args, name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
}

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
      );
      remember({
        incidentId: incident.incidentId,
        lat: Number(option(args, 'lat', '31.7683')),
        lon: Number(option(args, 'lon', '35.2137')),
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
      const incident = await openIncident(option(args, 'name', 'Demo exercise'), lat, lon);
      const run = await startRun({
        incidentId: incident.incidentId,
        count: Number(option(args, 'count', '40')),
        seed: Number(option(args, 'seed', '1')),
        area: { lat, lon, radiusM: Number(option(args, 'radius', '600')) },
      });
      remember({ incidentId: incident.incidentId, runId: run.runId, lat, lon });
      console.log(`Incident ${incident.incidentId} (${incident.mode}) opened.`);
      print(run);
      console.log(`\nOpen the C2: ${c2Url}/incidents/${incident.incidentId}`);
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
