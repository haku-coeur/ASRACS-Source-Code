// Adapted from ASCS/dashboard/js/logger.js. Bounded, source-aware CSV recording.
const MAX_ROWS = 12000;
const fields = ['time','source','bootId','seq','ms','state','killed','sensorValid','calibrated','pitch','roll','aoa','pitchRate','rollRate','link','protection','targetPitch','targetAlt','speed','altitude','vs','throttle','recovery','drops','errors','calibrating','gamma','envelope','loadFactor'];
// loadFactor is a protocol v2 telemetry field, so it is always recorded above.
const physicsFields = ['flightPathDeg', 'verticalSpeedFpm', 'densityKgM3',
  'dynamicPressurePa', 'projectedLiftRatio', 'stallSpeedKt',
  'liftN', 'dragN', 'thrustN', 'weightN', 'stalled', 'groundContact'];
const modelFields = ['modelConfidence','modelFlags','modelValid','modelAgeMs'];
// Connected mode (rig protocol v3): the engine row plus the rig's measured
// pitch, the engine's pitch command, and the servo target, state and pulses.
const rigFields = ['rigBootId','rigFresh','rigPitchDeg','rigCommandDeg','rigTargetDeg',
  'rigDrive','rigLeftUs','rigRightUs','rigFault'];
const diagnosticFields = ['specificEnergyJPerKg','netSpecificPowerWPerKg',
  'pitchSurfaceCommand','rollSurfaceCommand','pitchMomentNm','rollMomentNm'];
const csvCell = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
export class Recorder {
  rows = [];
  active = false;
  start() { this.rows = []; this.active = true; }
  stop() { this.active = false; }
  append(source, bootId, t, physics, modelStatus = null, rig = null) {
    if (!this.active) return true;
    if (this.rows.length >= MAX_ROWS) { this.active = false; return false; }
    const row = { time: new Date().toISOString(), source, bootId, ...t };
    if (physics) {
      row.flightModel = source === 'simulation' ? 'generic-fixed-wing' : 'generic-fixed-wing-onboard-illustrative';
      for (const field of physicsFields) row[field] = physics[field];
      row.loadFactor = t.loadFactor ?? physics.loadFactor;
      for (const field of diagnosticFields) row[field] = physics[field];
    }
    if (source === 'serial' && modelStatus) {
      row.modelConfidence = modelStatus.confidence;
      row.modelFlags = modelStatus.flags;
      row.modelValid = modelStatus.valid;
      row.modelAgeMs = modelStatus.modelAgeMs;
    }
    if (rig) for (const field of rigFields) row[field] = rig[field];
    this.rows.push(row);
    return true;
  }
  toCsv() {
    const base = this.rows.some(row => row.flightModel || row.modelFlags !== undefined)
      ? [...fields, 'flightModel', ...physicsFields, ...modelFields, ...diagnosticFields] : fields;
    const columns = this.rows.some(row => row.rigBootId !== undefined) ? [...base, ...rigFields] : base;
    const lines = [columns.join(','), ...this.rows.map(row => columns.map(field => csvCell(row[field])).join(','))];
    return lines.join('\r\n') + '\r\n';
  }
  // name: optional file-name stem (a scenario run names its trial); a timestamp is appended.
  download(name = 'asracs') {
    const url = URL.createObjectURL(new Blob([this.toCsv()], { type:'text/csv;charset=utf-8' }));
    const file = `${name}-${new Date().toISOString().replaceAll(':','-')}.csv`;
    const a = document.createElement('a'); a.href = url; a.download = file; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return file;
  }
}
