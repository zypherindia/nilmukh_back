const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const qs = require('qs');
const performDatabaseBackup = require('./cron/jobs/databaseBackup');
const constant = require('@/config/constant');
const vars = require('@/config/var');
const Logger = require('./service/logger');
const errorHandler = require('@/middleware/errorHandler');
const apiRoutes = require('@/routes/app.route');
const MarkdownServer = require('./lib/markdownServer');
const { databaseBackupCron, defaultEmployeeAttendanceCron, releaseExpiredReservationsCron } = require('./cron/job');
const Store = require('./service/store');

const app = express();

app.set('view engine', 'ejs');

app.use(morgan(':method :url Status : :status, Time taken: :response-time ms', {
  stream: {
    write: (message) => Logger.info(message),
  },
}));

// app.use((req, res, next) => {
//   if (!Store.get('is_black')) {
//     return res.status(503).json({ code: 'server_under_maintenance', message: 'Server under maintenance' });
//   }
//   const rawQuery = req.url.split('?')[1] || '';
//   req.customQuery = qs.parse(rawQuery);
//   return next();

// });

const JSON_BODY_LIMIT = '15mb';

app.use(cors({ origin: true, credentials: true }));

app.use(
  '/api/ecommerce/payments/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
);

app.use(express.json({ limit: JSON_BODY_LIMIT }));
app.use(cookieParser());
app.use(express.urlencoded({ extended: true, limit: JSON_BODY_LIMIT }));

app.get('/ping', (req, res) => { res.send('pong'); });
app.use('/docs', MarkdownServer('docs'));
app.use('/files', express.static(constant.fileStoragePath));
app.use('/api', apiRoutes);
// app.get('/backup', async (req, res) => {
//   await performDatabaseBackup();
//   res.send('Backup completed');
// });
// if (vars.env === 'prod') {
//   databaseBackupCron.start();
// }
// defaultEmployeeAttendanceCron.start();
releaseExpiredReservationsCron.start();
app.use(errorHandler);

module.exports = app;
