#!/usr/bin/env node
// Shows how Code.gs reads one alert.
//
//     node tests/try-alert.js alert.txt [config.json]
//
// alert.txt: the email subject on the first line, the body after it.
// config.json (optional): your config file, so the currency, subject words
// and account names match yours.
//
// Keep real alerts out of the repository (they hold balances). Make the file
// on your own computer and delete it afterwards.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

if (process.argv.length < 3) {
  console.log("Usage: node tests/try-alert.js alert.txt [config.json]");
  process.exit(1);
}
const ctx = { module: { exports: {} }, console };
vm.createContext(ctx);
vm.runInContext(["Room.gs", "Code.gs"].map((f) =>
  fs.readFileSync(path.join(__dirname, "..", "apps-script", f), "utf8")).join("\n"), ctx);
const G = ctx.module.exports;

if (process.argv[3]) {
  const cfg = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
  if (cfg.currency) G.CONFIG.currency = cfg.currency;
  if (cfg.subject_marker) G.CONFIG.subjectMarker = cfg.subject_marker;
  if (cfg.accounts) Object.assign(G.CONFIG.accounts, cfg.accounts);
}

const text = fs.readFileSync(process.argv[2], "utf8").replace(/\r/g, "");
const [subject, ...rest] = text.split("\n");
let body = rest.join("\n");
if (/<\w+[^>]*>/.test(body)) body = G.htmlToText(body);
const fact = G.parseAlert(subject, body);

console.log("Subject:", subject);
console.log("Fields as the parser sees them:\n" + G.normalise(body).split("\n").map((l) => "  " + l).join("\n"));
console.log("\nRead as:", JSON.stringify(fact, null, 2));
if (!fact) {
  console.log("\nNot read. Check that the subject contains", JSON.stringify(G.CONFIG.subjectMarker),
    "and that the body has an account (Card / Checking / Savings) and an 'Available balance:'.",
    "See docs/bank-adapter.md.");
}
