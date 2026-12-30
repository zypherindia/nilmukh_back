const multer = require('multer');
const path = require('path');
const storage = require('./storage');
const ServerError = require('../../utils/serverError');

const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'];
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v'];
const validFileExtensions = [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS];

const fileFilter = (req, file, cb) => {
  const fileExtension = path.extname(file.originalname).toLowerCase().slice(1);
  if (validFileExtensions.includes(fileExtension)) {
    cb(null, true);
    return;
  }
  cb(
    new ServerError(
      'INVALID_DATA',
      'Please upload a valid photo (jpg, png, webp) or video (mp4, webm, mov).',
    ),
    false,
  );
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 52428800 }, // 50MB for videos
});

module.exports = upload;
