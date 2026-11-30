import pino from "pino";

import { getEnv } from "../config/env.js";

export const logger = pino({
  level: getEnv().LOG_LEVEL,
  redact: {
    paths: [
      'req.headers["x-admin-key"]',
      "req.headers.authorization",
      "req.body.token",
      "req.body.code",
      "res.body.token",
      "res.body.key",
      "req.body.key",
      "res.headers['set-cookie']",
    ],
    censor: "[redactado]",
  },
});
