const ipRangeCheck = require('ip-range-check');
const { db } = require('../db/init');

/** Client IP as seen by Express (honours TRUST_PROXY only when enabled in server.js). */
function getClientIp(req) {
  let ip = req.ip || req.socket.remoteAddress || '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

/** Checks the device's IP against the whitelisted campus Wi-Fi subnet(s) from .env (CAMPUS_SUBNETS). */
function isIpInCampus(ip) {
  if (process.env.ALLOW_LOCALHOST_BYPASS === 'true' && (ip === '127.0.0.1' || ip === '::1')) return true;
  const subnets = (process.env.CAMPUS_SUBNETS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (subnets.length === 0) return true; // no subnet configured = IP check not enforced, GPS check still applies
  try {
    return ipRangeCheck(ip, subnets);
  } catch (err) {
    return false;
  }
}

/** Great-circle distance between two lat/lng points, in meters (Haversine formula). */
function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Checks GPS coordinates against registered campus locations.
 * Locations tagged with a department only match users from that department;
 * locations with no department tag (NULL) are open to everyone.
 */
function findNearestVenue(latitude, longitude, userDepartment) {
  const all = db
    .prepare('SELECT id, name, latitude, longitude, radius_meters, department FROM venues WHERE latitude IS NOT NULL AND longitude IS NOT NULL')
    .all();
  const venues = all.filter((v) => !v.department || v.department === String(userDepartment || '').toUpperCase());
  let best = null;
  for (const v of venues) {
    const d = distanceMeters(latitude, longitude, v.latitude, v.longitude);
    if (!best || d < best.distance) best = { venue: v, distance: d };
  }
  if (!best) return { inside: false, distance: null, venues: all };
  return { inside: best.distance <= best.venue.radius_meters, distance: Math.round(best.distance), nearest: best.venue.name, venues: all };
}

/**
 * Runs the full IP + GPS + accuracy check used by every self check-in flow
 * (student OTP, student class code, staff OTP, staff class code).
 * Returns { ok: true } or { ok: false, status, error, extra }.
 */
function verifyLocation(req, department) {
  const { latitude, longitude, accuracy } = req.body;

  if (typeof latitude !== 'number' || typeof longitude !== 'number') {
    return { ok: false, status: 400, error: 'Location not available. Please allow location access and try again.' };
  }
  if (typeof accuracy === 'number' && accuracy > 100) {
    return {
      ok: false,
      status: 400,
      error: `Your device's GPS signal is too weak (±${Math.round(accuracy)}m). Move to an open area and try again.`,
    };
  }

  const clientIp = getClientIp(req);
  if (!isIpInCampus(clientIp)) {
    return { ok: false, status: 403, error: 'You must be connected to the campus Wi-Fi network to check in.' };
  }

  const geo = findNearestVenue(latitude, longitude, department);
  if (geo.venues.length === 0) {
    return { ok: false, status: 403, error: 'No campus locations have been configured yet. Contact your admin.' };
  }
  if (!geo.inside) {
    return {
      ok: false,
      status: 403,
      error: 'Please step into the campus venue to check in!',
      extra: { distanceMeters: geo.distance, nearestVenue: geo.nearest },
    };
  }
  return { ok: true };
}

module.exports = { getClientIp, isIpInCampus, distanceMeters, findNearestVenue, verifyLocation };
