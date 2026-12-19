const cron = require('node-cron');
const Logger = require('../service/logger');
const performDatabaseBackup = require('./jobs/databaseBackup');
const markAllEmployeesPresent = require('./jobs/defaultEmployeeAttendance');
const releaseExpiredReservations = require('./jobs/releaseExpiredReservations');

// ┌────────────── second (optional)
// │ ┌──────────── minute
// │ │ ┌────────── hour
// │ │ │ ┌──────── day of month
// │ │ │ │ ┌────── month
// │ │ │ │ │ ┌──── day of week
// │ │ │ │ │ │
// │ │ │ │ │ │
// * * * * * *

exports.databaseBackupCron = cron.schedule(
  '0 8,12,16 * * *', // 3 times daily at 8am, 12pm, and 4pm
  async () => {
    Logger.info('Starting scheduled database backup...');
    await performDatabaseBackup();
    Logger.info('Scheduled database backup completed');
  },
  {
    scheduled: false,
    timezone: 'Asia/Kolkata',
  },
);

exports.defaultEmployeeAttendanceCron = cron.schedule(
  '12 0 * * *', // daily at 12:00 AM
  async () => {
    Logger.info('Starting daily default employee attendance cron...');
    await markAllEmployeesPresent();
    Logger.info('Daily default employee attendance cron completed');
  },
  {
    scheduled: false,
    timezone: 'Asia/Kolkata',
  },
);

exports.releaseExpiredReservationsCron = cron.schedule(
  '* * * * *', // every minute — 13m pay-hold cleanup
  async () => {
    Logger.info('Starting release-expired-reservations cron...');
    const released = await releaseExpiredReservations();
    Logger.info(
      `Release-expired-reservations cron completed (released=${released ?? 0})`,
    );
  },
  {
    scheduled: false,
    timezone: 'Asia/Kolkata',
  },
);
