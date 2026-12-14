const ipRangeCheck = require('ip-range-check');
const pool = require('../db/postgres');

/** Get client IP */
function getClientIp(req) {
  let ip = req.ip || req.socket.remoteAddress || '';

  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }

  return ip;
}

/** Check campus Wi-Fi IP */
function isIpInCampus(ip) {
  if (
    process.env.ALLOW_LOCALHOST_BYPASS === 'true' &&
    (ip === '127.0.0.1' || ip === '::1')
  ) {
    return true;
  }

  const subnets = (process.env.CAMPUS_SUBNETS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (subnets.length === 0) return true;

  try {
    return ipRangeCheck(ip, subnets);
  } catch (err) {
    return false;
  }
}

/** Calculate distance in meters */
function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;

  const toRad = (d) => (d * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Find nearest eligible campus venue using Neon */
async function findNearestVenue(latitude, longitude, userDepartment) {
  const result = await pool.query(
    `SELECT id, name, latitude, longitude,
            radius_meters, department
     FROM venues
     WHERE latitude IS NOT NULL
       AND longitude IS NOT NULL`
  );

  const all = result.rows;

  const departmentName = String(userDepartment || '').toUpperCase();

  const venues = all.filter(
    (v) =>
      !v.department ||
      String(v.department).toUpperCase() === departmentName
  );

  let best = null;

  for (const venue of venues) {
    const d = distanceMeters(
      latitude,
      longitude,
      Number(venue.latitude),
      Number(venue.longitude)
    );

    if (!best || d < best.distance) {
      best = {
        venue,
        distance: d
      };
    }
  }

  if (!best) {
    return {
      inside: false,
      distance: null,
      venues: all
    };
  }

  return {
    inside: best.distance <= Number(best.venue.radius_meters || 60),
    distance: Math.round(best.distance),
    nearest: best.venue.name,
    venues
  };
}

/** Full IP + GPS verification */
async function verifyLocation(req, department) {
  try {
    const { latitude, longitude, accuracy } = req.body;

    if (
      typeof latitude !== 'number' ||
      typeof longitude !== 'number' ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ) {
      return {
        ok: false,
        status: 400,
        error: 'Location not available. Please allow location access and try again.'
      };
    }

    if (typeof accuracy === 'number' && accuracy > 100) {
      return {
        ok: false,
        status: 400,
        error: `Your device's GPS signal is too weak (±${Math.round(accuracy)}m). Move to an open area and try again.`
      };
    }

    const clientIp = getClientIp(req);

    if (!isIpInCampus(clientIp)) {
      return {
        ok: false,
        status: 403,
        error: 'You must be connected to the campus Wi-Fi network to check in.'
      };
    }

    const geo = await findNearestVenue(
      latitude,
      longitude,
      department
    );

    if (geo.venues.length === 0) {
      return {
        ok: false,
        status: 403,
        error: 'No campus locations have been configured yet. Contact your admin.'
      };
    }

    if (!geo.inside) {
      return {
        ok: false,
        status: 403,
        error: 'Please step into the campus venue to check in!',
        extra: {
          distanceMeters: geo.distance,
          nearestVenue: geo.nearest
        }
      };
    }

    return { ok: true };

  } catch (err) {
    console.error('Location verification error:', err);

    return {
      ok: false,
      status: 500,
      error: 'Unable to verify your location. Please try again.'
    };
  }
}

module.exports = {
  getClientIp,
  isIpInCampus,
  distanceMeters,
  findNearestVenue,
  verifyLocation
};