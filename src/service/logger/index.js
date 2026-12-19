const fs = require('node:fs');
const path = require('node:path');
const winston = require('winston');
const config = require('./config');
const { loggerOptions } = require('../../config/var');

const { format, transports } = winston;
const { combine, timestamp, printf, colorize, uncolorize, errors } = format;

winston.addColors(config.customLevels.colors);

const logsDir = path.join(process.cwd(), 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

const TS = timestamp({ format: 'YYYY-MM-DD HH:mm:ss' });

const consoleFormate = {
  dev: printf((info) => `[${info.timestamp}] ${info.level} : ${info.message} ${info.stack ? `\n ${info.stack}` : ''}`),
  prod: printf((info) => `[${info.timestamp}]  {"level": "${info.level}", "service":"${info.service}", "message":"${info.stack ? info.stack : String(info.message || '').trim()}"}`),
};

/** Readable error-only lines for logs/error.log */
const errorFileFormat = printf((info) => {
  const message = String(info.message || '').trim();
  const method = info.method ? ` ${info.method}` : '';
  const url = info.url ? ` ${info.url}` : '';
  const code = info.code ? ` code=${info.code}` : '';
  const lines = [
    `[${info.timestamp}] ERROR${method}${url}${code} | ${message}`,
  ];
  if (info.stack) lines.push(String(info.stack));
  return lines.join('\n');
});

const consoleLogOptions = {
  level: loggerOptions.consoleLogLevel,
  handleExceptions: true,
  format: combine(
    errors({ stack: true }),
    TS,
    loggerOptions.env === 'dev' ? colorize() : uncolorize(),
    consoleFormate[loggerOptions.env] || consoleFormate.dev,
  ),
};

/** Always: errors only → logs/error.log */
const errorFileTransport = new transports.File({
  level: 'error',
  filename: path.join(logsDir, 'error.log'),
  maxSize: '5m',
  maxFiles: 5,
  handleExceptions: true,
  format: combine(errors({ stack: true }), TS, errorFileFormat),
});

const activeTransports = [
  new transports.Console(consoleLogOptions),
  errorFileTransport,
];

const fileLevel = String(loggerOptions.fileLogLevel || 'false').trim().toLowerCase();
if (fileLevel && fileLevel !== 'false') {
  activeTransports.push(new transports.File({
    level: fileLevel,
    filename: path.join(logsDir, 'combine.log'),
    maxSize: '1m',
    maxFiles: 3,
    format: combine(TS, consoleFormate.prod),
  }));
}

const logger = winston.createLogger({
  levels: config.customLevels.levels,
  defaultMeta: { service: loggerOptions.appName },
  transports: activeTransports,
  exitOnError: false,
});

module.exports = logger;
