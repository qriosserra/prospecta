'use strict';

const fs = require('fs');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CSV_PATH = 'csv/resultats-6-rating.csv';
const EARTH_RADIUS_KM = 6371;
const COLUMN_NOM = 'nom';
const COLUMN_GPS = 'coordonnees_gps';

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function main() {
  const companies = loadCompaniesFromCSV(CSV_PATH);
  const distMatrix = buildDistanceMatrix(companies);
  const bestPath = findBestOpenPath(companies.length, distMatrix);
  printRoute(bestPath, companies, distMatrix);
  printGoogleMapsUrl(bestPath, companies);
}

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

function loadCompaniesFromCSV(csvPath) {
  const content = fs.readFileSync(csvPath, 'utf8');
  const lines = content.trim().split(/\r?\n/);
  const headers = parseCSVLine(lines[0]);
  const nomIndex = headers.indexOf(COLUMN_NOM);
  const gpsIndex = headers.indexOf(COLUMN_GPS);

  return lines.slice(1).filter(Boolean).map(line => {
    const fields = parseCSVLine(line);
    const [lat, lon] = fields[gpsIndex].split(',').map(Number);
    return { name: fields[nomIndex], lat, lon };
  });
}

function parseCSVLine(line) {
  const fields = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === '"') {
      i++;
      let field = '';
      while (i < line.length && line[i] !== '"') {
        field += line[i++];
      }
      i++;
      fields.push(field);
      if (line[i] === ',') i++;
    } else {
      let end = i;
      while (end < line.length && line[end] !== ',') end++;
      fields.push(line.slice(i, end));
      i = end + 1;
    }
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Distance computation
// ---------------------------------------------------------------------------

function buildDistanceMatrix(companies) {
  const n = companies.length;
  const matrix = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const distance = haversineKm(
        companies[i].lat, companies[i].lon,
        companies[j].lat, companies[j].lon,
      );
      matrix[i][j] = distance;
      matrix[j][i] = distance;
    }
  }
  return matrix;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = degrees => (degrees * Math.PI) / 180;
  const deltaLat = toRad(lat2 - lat1);
  const deltaLon = toRad(lon2 - lon1);
  const sinHalfLat = Math.sin(deltaLat / 2);
  const sinHalfLon = Math.sin(deltaLon / 2);
  const a = sinHalfLat * sinHalfLat
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinHalfLon * sinHalfLon;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

// ---------------------------------------------------------------------------
// TSP solver: nearest-neighbor + 2-opt, open path
// ---------------------------------------------------------------------------

function findBestOpenPath(nodeCount, distMatrix) {
  let bestPath = null;
  let bestLength = Infinity;

  for (let startNode = 0; startNode < nodeCount; startNode++) {
    const path = buildNearestNeighborPath(startNode, nodeCount, distMatrix);
    improveTwoOpt(path, distMatrix);
    const length = computeOpenPathLength(path, distMatrix);
    if (length < bestLength) {
      bestLength = length;
      bestPath = path.slice();
    }
  }

  return bestPath;
}

function buildNearestNeighborPath(startNode, nodeCount, distMatrix) {
  const visited = new Array(nodeCount).fill(false);
  const path = [startNode];
  visited[startNode] = true;

  for (let step = 1; step < nodeCount; step++) {
    const current = path[path.length - 1];
    let nearest = -1;
    let nearestDist = Infinity;
    for (let candidate = 0; candidate < nodeCount; candidate++) {
      if (!visited[candidate] && distMatrix[current][candidate] < nearestDist) {
        nearest = candidate;
        nearestDist = distMatrix[current][candidate];
      }
    }
    path.push(nearest);
    visited[nearest] = true;
  }

  return path;
}

function improveTwoOpt(path, distMatrix) {
  const n = path.length;
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < n - 2; i++) {
      for (let j = i + 2; j < n; j++) {
        const edgeBefore = distMatrix[path[i]][path[i + 1]]
          + (j + 1 < n ? distMatrix[path[j]][path[j + 1]] : 0);
        const edgeAfter = distMatrix[path[i]][path[j]]
          + (j + 1 < n ? distMatrix[path[i + 1]][path[j + 1]] : 0);
        if (edgeAfter < edgeBefore - 1e-10) {
          reverseSubpath(path, i + 1, j);
          improved = true;
        }
      }
    }
  }
}

function reverseSubpath(path, left, right) {
  while (left < right) {
    const temp = path[left];
    path[left] = path[right];
    path[right] = temp;
    left++;
    right--;
  }
}

function computeOpenPathLength(path, distMatrix) {
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    total += distMatrix[path[i]][path[i + 1]];
  }
  return total;
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

function printRoute(path, companies, distMatrix) {
  const totalKm = computeOpenPathLength(path, distMatrix);
  console.log('\n=== Chemin TSP optimal (chemin ouvert) ===\n');
  for (let i = 0; i < path.length; i++) {
    const company = companies[path[i]];
    if (i < path.length - 1) {
      const legKm = distMatrix[path[i]][path[i + 1]];
      console.log(`${String(i + 1).padStart(2)}. ${company.name.padEnd(40)} → ${legKm.toFixed(2)} km`);
    } else {
      console.log(`${String(i + 1).padStart(2)}. ${company.name.padEnd(40)}   (fin)`);
    }
  }
  console.log(`\nDistance totale : ${totalKm.toFixed(2)} km`);
}

function printGoogleMapsUrl(path, companies) {
  const waypoints = path.map(i => `${companies[i].lat},${companies[i].lon}`).join('/');
  const url = `https://www.google.com/maps/dir/${waypoints}`;
  console.log(`\nGoogle Maps (note : UI limité à ~10 points, URL complète) :\n${url}\n`);
}

// ---------------------------------------------------------------------------

main();
