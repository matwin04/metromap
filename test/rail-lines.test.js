// The tracks drawn for rail routes (server/rail-lines.js), on made-up lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { railLines, routeKind } from "../server/rail-lines.js";

const route = (id, shapeIds, stations = []) => ({ id, name: id, color: null, kind: "rail", shapeIds, stations });
// An east-west track at a latitude; 0.01 degrees of longitude is about 920 m.
const track = (lat, from, to) => [[lat, from], [lat, to]];

test("route types map to the mode filter's kinds", () => {
  assert.deepEqual(["0", "1", "2", "3", "", "109", "401", "900", "700"].map(routeKind), ["lightrail", "subway", "rail", "bus", "bus", "rail", "subway", "lightrail", "bus"]);
});

test("both directions and short turns are drawn once, branches are kept", () => {
  const shapes = new Map([
    ["east", track(34, -118.3, -118.1)],
    ["west", track(34.0002, -118.1, -118.3)], // the other track, 22 m away
    ["short", track(34, -118.3, -118.2)],
    ["branch", [[34, -118.3], [34, -118.2], [34.05, -118.2]]]
  ]);
  const [line] = railLines([route("A", [...shapes.keys()])], shapes);
  assert.equal(line.paths.length, 2);
  assert.ok(line.paths.flatMap((p) => p.points).some(([lat]) => lat > 34.049));
});

test("shared track says how many lines are already on it", () => {
  const shapes = new Map([["a", track(34, -118.3, -118.2)], ["b", track(34, -118.25, -118.1)]]);
  const lines = railLines([route("A", ["a"]), route("B", ["b"])], shapes);
  assert.deepEqual(lines.map((l) => l.paths.map((p) => p.shared)), [[0], [1, 0]]);
});

test("a route whose trips name no shape gets the one past its stations, or a line between them", () => {
  const shapes = new Map([["right", [[34, -118.3], [34.02, -118.2], [34, -118.1]]], ["wrong", track(35, -118.3, -118.1)]]);
  const stations = [[34, -118.3], [34.02, -118.2], [34, -118.1]];
  const [line] = railLines([route("A", [], stations)], shapes);
  assert.deepEqual(line.paths[0].points, shapes.get("right"));
  const [joined] = railLines([route("A", [], stations)], new Map());
  assert.deepEqual(joined.paths[0].points, stations);
});
