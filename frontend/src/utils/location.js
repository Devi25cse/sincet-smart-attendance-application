/**
 * Asks the browser for the device's GPS position. Resolves with
 * { latitude, longitude, accuracy } or rejects with a friendly Error.
 */
export function getLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location is not supported on this device/browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
      }),
      (err) => {
        const msg = err.code === 1
          ? 'Location permission denied. Please allow location access in your browser settings and try again.'
          : 'Could not get your location. Please try again in an open area.';
        reject(new Error(msg));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

/** Turns an axios error from a check-in call into one readable sentence (adds the distance when the server sent it). */
export function describeCheckinError(err, fallback) {
  if (err.response) {
    const d = err.response.data || {};
    if (d.distanceMeters) return `${d.error} (you are about ${d.distanceMeters}m from ${d.nearestVenue})`;
    return d.error || fallback;
  }
  return err.message || fallback;
}
