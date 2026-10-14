// Explicit CommonJS entrypoint for Vercel's Express runtime.
const express = require("express");
const app = express();
app.use(require("../dist/vercel.cjs"));
module.exports = app;
