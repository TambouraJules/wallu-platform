"use strict";
/* ============================================================
   WALLU GEO — the shared coordinate frame between agent-app (which thinks in
   real latitude/longitude, for its Leaflet map) and control-center (which
   thinks in x/y units on a stylized 1000×640 SVG city map). Both apps load
   this file so "Résidence Almadies" means the exact same point on both
   maps, and a position published by one can be plotted correctly by the
   other. See ../ARCHITECTURE-PROPOSAL.md, "Palier 1".

   The constants below are control-center's own map anchor (it owns the
   visual city — streets, résidence polygons — so its frame is the ground
   truth); agent-app converts into/out of it instead of inventing its own.
   ============================================================ */
(function(global){
  const BASE_LAT = 14.7460, BASE_LNG = -17.5100;

  function gpsFromXY(x, y){
    return { lat: BASE_LAT + (300 - y) * 0.000021, lng: BASE_LNG + (x - 500) * 0.000024 };
  }
  function xyFromGps(lat, lng){
    return { x: 500 + (lng - BASE_LNG) / 0.000024, y: 300 - (lat - BASE_LAT) / 0.000021 };
  }

  // Canonical résidence centroids, in control-center's own x/y svg space —
  // the same points its map draws the résidence polygons around.
  const RESIDENCE_XY = {
    'Résidence Almadies': { x:250, y:210 },
    'Résidence Ngor':     { x:715, y:150 },
    'Résidence Mermoz':   { x:220, y:470 },
    'Résidence Fann':     { x:705, y:440 },
  };
  const RESIDENCE_GEO = {};
  Object.keys(RESIDENCE_XY).forEach(name => {
    RESIDENCE_GEO[name] = gpsFromXY(RESIDENCE_XY[name].x, RESIDENCE_XY[name].y);
  });

  // Haversine-ish flat-earth approximation good enough at this city scale
  // (a few km), consistent with how both apps already treat distance.
  function metersBetween(a, b){
    const dLat = (a.lat - b.lat) * 110540; // meters per degree latitude, ~constant
    const dLng = (a.lng - b.lng) * 111320 * Math.cos(((a.lat+b.lat)/2) * Math.PI/180);
    return Math.hypot(dLat, dLng);
  }

  global.WalluGeo = { BASE_LAT, BASE_LNG, gpsFromXY, xyFromGps, RESIDENCE_XY, RESIDENCE_GEO, metersBetween };
})(window);
