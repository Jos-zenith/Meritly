/**
 * JavaScript source of the job handler that runs inside a worker
 * (Node worker_threads on the server, a Web Worker in the browser).
 * Kept as a string so the same logic runs in both without a bundler step.
 *
 * Job:    { id, schema: [table, [col, type][]][], tables: {table: rows[][]}, sql, maxRows }
 * Result: { id, ok, columns, rows, truncated, ms } | { id, ok:false, error, ms }
 */
export const JOB_HANDLER_SOURCE = `
function runJob(SQL, job) {
  var t0 = Date.now();
  var db;
  try {
    db = new SQL.Database();
    db.run("BEGIN");
    for (var i = 0; i < job.schema.length; i++) {
      var t = job.schema[i][0], cols = job.schema[i][1];
      db.run("CREATE TABLE " + t + " (" + cols.map(function (c) { return c[0] + " " + c[1]; }).join(", ") + ")");
      var ins = db.prepare("INSERT INTO " + t + " VALUES (" + cols.map(function () { return "?"; }).join(",") + ")");
      var rows = job.tables[t] || [];
      for (var r = 0; r < rows.length; r++) ins.run(rows[r]);
      ins.free();
    }
    db.run("COMMIT");
    var stmt = db.prepare(job.sql);
    var columns = stmt.getColumnNames();
    var out = [], truncated = false;
    while (stmt.step()) {
      if (out.length >= job.maxRows) { truncated = true; break; }
      out.push(stmt.get());
    }
    stmt.free();
    return { id: job.id, ok: true, columns: columns, rows: out, truncated: truncated, ms: Date.now() - t0 };
  } catch (e) {
    return { id: job.id, ok: false, error: String((e && e.message) || e), ms: Date.now() - t0 };
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
}
`;

export const NODE_WORKER_SOURCE = `
const { parentPort, workerData } = require("worker_threads");
const fs = require("fs");
const initSqlJs = require(workerData.sqlJsPath);
${JOB_HANDLER_SOURCE}
initSqlJs({ wasmBinary: fs.readFileSync(workerData.wasmPath) }).then(function (SQL) {
  parentPort.postMessage({ type: "ready" });
  parentPort.on("message", function (job) { parentPort.postMessage(Object.assign({ type: "result" }, runJob(SQL, job))); });
}).catch(function (e) { parentPort.postMessage({ type: "fatal", error: String(e && e.message || e) }); });
`;

export const browserWorkerSource = (base: string) => `
importScripts(${JSON.stringify(base + "/sql/sql-wasm.js")});
${JOB_HANDLER_SOURCE}
var ready = initSqlJs({ locateFile: function (f) { return ${JSON.stringify(base + "/sql/")} + f; } });
ready.then(function () { postMessage({ type: "ready" }); }).catch(function (e) { postMessage({ type: "fatal", error: String(e && e.message || e) }); });
onmessage = function (ev) { ready.then(function (SQL) { postMessage(Object.assign({ type: "result" }, runJob(SQL, ev.data))); }); };
`;
