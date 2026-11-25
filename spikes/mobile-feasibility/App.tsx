import * as Battery from 'expo-battery';
import * as Device from 'expo-device';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import {
  formatRunExportCsv,
  formatRunExportJson,
  type SpikeRunRecord,
  type SpikeSampleRecord,
} from './src/export-format.ts';
import {
  computeBatteryDrainPerHour,
  computeGapReport,
  DEFAULT_GAP_THRESHOLD_MS,
  DEFAULT_SAMPLING_INTERVAL_MS,
  formatDurationMs,
} from './src/gap-analysis.ts';
import {
  getPermissionSummary,
  readBatteryPercent,
  requestLocationPermissions,
  startSpikeRun,
  stopSpikeRun,
  type PermissionSummary,
} from './src/location-task.ts';
import { clearAllRuns, getLatestRun, getSamplesForRun } from './src/storage.ts';

// Edit this string during step (b) of RUNBOOK.md to verify JS updates over LAN without rebuilding.
const LAN_JS_CHECK_MARKER = 'JS Reload Check: v1';

const DURATION_PRESETS_MIN = [5, 30, 60, 240] as const;

export default function App() {
  const [durationInput, setDurationInput] = useState('30');
  const [permissions, setPermissions] = useState<PermissionSummary>({
    servicesEnabled: false,
    foregroundGranted: false,
    backgroundGranted: false,
  });
  const [currentRun, setCurrentRun] = useState<SpikeRunRecord | null>(null);
  const [samples, setSamples] = useState<SpikeSampleRecord[]>([]);
  const [batteryPct, setBatteryPct] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const refreshState = useCallback(async () => {
    const [perms, pct] = await Promise.all([getPermissionSummary(), readBatteryPercent()]);
    setPermissions(perms);
    setBatteryPct(pct);

    const latest = getLatestRun();
    setCurrentRun(latest);
    setSamples(latest ? getSamplesForRun(latest.id) : []);
    setNowMs(Date.now());
  }, []);

  useEffect(() => {
    void refreshState();

    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshState();
      }
    });

    const batterySub = Battery.addBatteryLevelListener(({ batteryLevel }) => {
      if (Number.isFinite(batteryLevel) && batteryLevel >= 0) {
        setBatteryPct(Math.round(batteryLevel * 1000) / 10);
      }
    });

    const intervalId = setInterval(() => {
      const latest = getLatestRun();
      setCurrentRun(latest);
      if (latest) {
        setSamples(getSamplesForRun(latest.id));
      }
      setNowMs(Date.now());
    }, 1_000);

    return () => {
      appStateSub.remove();
      batterySub.remove();
      clearInterval(intervalId);
    };
  }, [refreshState]);

  const isRecording = currentRun?.status === 'running';

  const effectiveEndMs = currentRun
    ? (currentRun.endedAtMs ?? Math.max(currentRun.startedAtMs, nowMs))
    : 0;

  const report = currentRun
    ? computeGapReport({
        runStartedAtMs: currentRun.startedAtMs,
        runEndedAtMs: effectiveEndMs,
        sampleTimestampsMs: samples.map((s) => s.timestampMs),
        gapThresholdMs: DEFAULT_GAP_THRESHOLD_MS,
      })
    : null;

  const effectiveEndBattery = currentRun?.endBatteryPct ?? (isRecording ? batteryPct : null);
  const drainPerHour =
    currentRun && report
      ? computeBatteryDrainPerHour(
          currentRun.startBatteryPct,
          effectiveEndBattery,
          report.elapsedMs,
        )
      : null;

  const latestSample = samples.length > 0 ? samples[samples.length - 1] : null;

  const handleRequestPermissions = async () => {
    try {
      const updated = await requestLocationPermissions();
      setPermissions(updated);
      if (!updated.backgroundGranted) {
        setStatusMessage(
          'Background permission not granted yet. Open Settings and choose "Always" (iOS) or "Allow all the time" (Android).',
        );
      } else {
        setStatusMessage('Location permissions ready.');
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStart = async () => {
    const minutes = Number.parseInt(durationInput, 10);
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1_440) {
      Alert.alert('Invalid duration', 'Enter a duration between 1 and 1440 minutes.');
      return;
    }
    setBusy(true);
    setStatusMessage(null);
    try {
      await startSpikeRun(minutes);
      await refreshState();
      setStatusMessage(
        `Recording started (target ${minutes} min, interval ${DEFAULT_SAMPLING_INTERVAL_MS / 1000} s).`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(msg);
      Alert.alert('Could not start recording', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      await stopSpikeRun();
      await refreshState();
      setStatusMessage('Recording stopped.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    if (!currentRun || !report) {
      Alert.alert('No run to export', 'Start and record a run first.');
      return;
    }

    try {
      const deviceMeta = {
        platform: Platform.OS,
        osVersion: `${Platform.OS} ${Device.osVersion ?? String(Platform.Version)}`,
        deviceModel: Device.modelName ?? Device.deviceName ?? 'unknown',
      };

      const content =
        format === 'json'
          ? formatRunExportJson(currentRun, samples, report, deviceMeta)
          : formatRunExportCsv(currentRun, samples);

      const filename = `${currentRun.id}.${format}`;
      const file = new File(Paths.cache, filename);
      file.create({ overwrite: true });
      await file.write(content);

      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(file.uri, {
          mimeType: format === 'json' ? 'application/json' : 'text/csv',
          dialogTitle: `Export ${filename}`,
        });
      }
      setStatusMessage(`Exported ${filename} (${samples.length} samples).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Export failed: ${msg}`);
      Alert.alert('Export failed', msg);
    }
  };

  const handleClear = () => {
    if (isRecording) {
      Alert.alert('Stop recording first', 'Cannot clear data while a run is active.');
      return;
    }
    clearAllRuns();
    setCurrentRun(null);
    setSamples([]);
    setStatusMessage('Cleared stored spike runs.');
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>SAR S1-13 Mobile Feasibility Spike</Text>
        <Text style={styles.subtitle}>
          Throwaway app · {Platform.OS} {Device.osVersion ?? Platform.Version} ·{' '}
          {Device.modelName ?? 'device'}
        </Text>
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{LAN_JS_CHECK_MARKER}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>1. Permissions</Text>
          <Text style={styles.rowText}>
            Location services: {permissions.servicesEnabled ? 'ON' : 'OFF'}
          </Text>
          <Text style={styles.rowText}>
            Foreground permission: {permissions.foregroundGranted ? 'GRANTED' : 'MISSING'}
          </Text>
          <Text style={styles.rowText}>
            Background permission: {permissions.backgroundGranted ? 'GRANTED' : 'MISSING'}
          </Text>
          <View style={styles.buttonRow}>
            <Pressable style={styles.secondaryBtn} onPress={handleRequestPermissions}>
              <Text style={styles.btnText}>Request Permissions</Text>
            </Pressable>
            <Pressable style={styles.secondaryBtn} onPress={() => void Linking.openSettings()}>
              <Text style={styles.btnText}>Open Settings</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>2. Run Configuration</Text>
          <Text style={styles.hint}>
            Target duration (minutes). ADR-0010 / NFR-502 baseline is 240 min (4 h); PO approved
            shorter runs (e.g. 30–60 min) for this spike. Sampling interval: 5 s.
          </Text>
          <View style={styles.presetRow}>
            {DURATION_PRESETS_MIN.map((preset) => {
              const selected = durationInput === String(preset);
              return (
                <Pressable
                  key={preset}
                  disabled={isRecording}
                  style={[styles.presetBtn, selected && styles.presetBtnSelected]}
                  onPress={() => setDurationInput(String(preset))}
                >
                  <Text style={styles.btnText}>{preset === 240 ? '240m (4h)' : `${preset}m`}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.inputRow}>
            <Text style={styles.rowText}>Custom minutes:</Text>
            <TextInput
              style={styles.input}
              editable={!isRecording}
              keyboardType="number-pad"
              value={durationInput}
              onChangeText={setDurationInput}
              placeholder="30"
              placeholderTextColor="#64748B"
            />
          </View>
          <View style={styles.buttonRow}>
            <Pressable
              style={[styles.primaryBtn, (isRecording || busy) && styles.disabledBtn]}
              disabled={isRecording || busy}
              onPress={() => void handleStart()}
            >
              <Text style={styles.btnText}>Start Run</Text>
            </Pressable>
            <Pressable
              style={[styles.dangerBtn, (!isRecording || busy) && styles.disabledBtn]}
              disabled={!isRecording || busy}
              onPress={() => void handleStop()}
            >
              <Text style={styles.btnText}>Stop Run</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>3. Live Metrics & Gap Report</Text>
          <MetricRow label="Status" value={currentRun ? currentRun.status.toUpperCase() : 'IDLE'} />
          <MetricRow
            label="Elapsed / Target"
            value={
              currentRun && report
                ? `${formatDurationMs(report.elapsedMs)} / ${currentRun.targetDurationMin} min`
                : '00:00:00'
            }
          />
          <MetricRow label="Sample count" value={String(report?.sampleCount ?? 0)} />
          <MetricRow
            label="Longest gap"
            value={report ? `${(report.longestGapMs / 1_000).toFixed(1)} s` : '—'}
          />
          <MetricRow
            label="Gaps > 120 s (NFR-402)"
            value={report ? String(report.gapsOverThresholdCount) : '—'}
            highlight={
              report
                ? report.gapsOverThresholdCount > 0
                  ? 'fail'
                  : report.sampleCount > 0
                    ? 'pass'
                    : undefined
                : undefined
            }
          />
          <MetricRow
            label="Battery (now / start)"
            value={`${batteryPct !== null ? `${batteryPct}%` : 'n/a'} / ${
              currentRun?.startBatteryPct !== null && currentRun?.startBatteryPct !== undefined
                ? `${currentRun.startBatteryPct}%`
                : 'n/a'
            }`}
          />
          <MetricRow
            label="Est. battery drain"
            value={drainPerHour !== null ? `${drainPerHour}% / hr` : '—'}
          />
          <MetricRow
            label="Last sample accuracy"
            value={
              latestSample?.accuracyM !== null && latestSample?.accuracyM !== undefined
                ? `${latestSample.accuracyM} m`
                : '—'
            }
          />
          <MetricRow
            label="Last sample (UTC)"
            value={latestSample ? new Date(latestSample.timestampMs).toISOString() : '—'}
          />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>4. Export Samples</Text>
          <View style={styles.buttonRow}>
            <Pressable
              style={[styles.secondaryBtn, !currentRun && styles.disabledBtn]}
              disabled={!currentRun}
              onPress={() => void handleExport('json')}
            >
              <Text style={styles.btnText}>Export JSON</Text>
            </Pressable>
            <Pressable
              style={[styles.secondaryBtn, !currentRun && styles.disabledBtn]}
              disabled={!currentRun}
              onPress={() => void handleExport('csv')}
            >
              <Text style={styles.btnText}>Export CSV</Text>
            </Pressable>
          </View>
          <Pressable
            style={[styles.ghostBtn, isRecording && styles.disabledBtn]}
            disabled={isRecording}
            onPress={handleClear}
          >
            <Text style={styles.ghostBtnText}>Clear Saved Runs</Text>
          </Pressable>
        </View>

        {statusMessage ? <Text style={styles.statusMessage}>{statusMessage}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function MetricRow({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: 'pass' | 'fail';
}) {
  return (
    <View style={styles.metricRow}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text
        style={[
          styles.metricValue,
          highlight === 'pass' && styles.passText,
          highlight === 'fail' && styles.failText,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0B1220',
  },
  container: {
    padding: 16,
    gap: 14,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  subtitle: {
    fontSize: 13,
    color: '#94A3B8',
  },
  banner: {
    backgroundColor: '#1E293B',
    borderColor: '#38BDF8',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  bannerText: {
    color: '#7DD3FC',
    fontWeight: '600',
    fontSize: 14,
  },
  card: {
    backgroundColor: '#111827',
    borderColor: '#1F2937',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#E2E8F0',
  },
  hint: {
    fontSize: 12,
    color: '#94A3B8',
    lineHeight: 18,
  },
  rowText: {
    fontSize: 14,
    color: '#E2E8F0',
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetBtn: {
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: 48,
    justifyContent: 'center',
  },
  presetBtnSelected: {
    backgroundColor: '#0369A1',
    borderColor: '#38BDF8',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  input: {
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 8,
    color: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 10,
    minWidth: 88,
    fontSize: 16,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: '#0284C7',
    borderRadius: 8,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  dangerBtn: {
    flex: 1,
    backgroundColor: '#DC2626',
    borderRadius: 8,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: '#334155',
    borderRadius: 8,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  ghostBtn: {
    borderColor: '#334155',
    borderWidth: 1,
    borderRadius: 8,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtnText: {
    color: '#CBD5E1',
    fontSize: 14,
    fontWeight: '600',
  },
  disabledBtn: {
    opacity: 0.45,
  },
  btnText: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '600',
  },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomColor: '#1F2937',
    borderBottomWidth: 1,
    paddingBottom: 6,
  },
  metricLabel: {
    fontSize: 14,
    color: '#94A3B8',
  },
  metricValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#F8FAFC',
    flexShrink: 1,
    textAlign: 'right',
  },
  passText: {
    color: '#4ADE80',
  },
  failText: {
    color: '#F87171',
  },
  statusMessage: {
    fontSize: 13,
    color: '#7DD3FC',
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 10,
  },
});
