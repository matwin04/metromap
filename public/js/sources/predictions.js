// =========================
// PREDICTIONS
// Keeps the open stop board or trip panel fresh: the agency's GTFS-realtime trip
// updates (agencies.js) plus its timetable (schedule.js). Nothing is fetched while
// no panel is open.
// =========================

let predictionTimer = null;

function findVehicleByTrip(mode, tripId) {
  if (!tripId) return null;
  return Object.keys(vehicles).find((k) => vehicles[k].mode === mode && String(vehicles[k].data.vehicle?.trip?.tripId) === tripId) || null;
}

function refreshPredictions() {
  const vehicle = vehicles[selectedKey];
  const mode = vehicle?.mode || selectedStop?.mode;
  if (!mode) return;
  refreshRtTrips(mode);
  if (vehicle) loadTripSchedule(mode, vehicle.data.vehicle?.trip?.tripId);
  else {
    const stop = findStop(mode, selectedStop.id);
    if (stop) loadStopSchedule(stop);
  }
}

function startPredictions() {
  clearInterval(predictionTimer);
  for (const mode of MODES) rtTripsLoaded[mode] = false;
  refreshPredictions();
  predictionTimer = setInterval(refreshPredictions, PREDICTIONS_REFRESH_MS);
}

function stopPredictions() {
  clearInterval(predictionTimer);
  predictionTimer = null;
}
