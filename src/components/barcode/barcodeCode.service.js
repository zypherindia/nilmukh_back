const ServerError = require('@/utils/serverError');

const incrementAlpha = (value) => {
  const chars = value.split('');
  let index = chars.length - 1;
  while (index >= 0) {
    if (chars[index] !== 'Z') {
      chars[index] = String.fromCharCode(chars[index].charCodeAt(0) + 1);
      return chars.join('');
    }
    chars[index] = 'A';
    index -= 1;
  }
  return `A${chars.join('')}`;
};

const getNextPrefix = (prefix) => {
  if (prefix.length === 1) {
    if (prefix !== 'Z') return String.fromCharCode(prefix.charCodeAt(0) + 1);
    return 'ZA';
  }
  if (prefix.startsWith('Z')) return `Z${incrementAlpha(prefix.slice(1))}`;
  return `${prefix}A`;
};

const parseAutoCode = (code) => {
  const match = /^([A-Z]+)(\d+)$/.exec(code);
  if (!match) return null;
  const [, prefix, numberPart] = match;
  const width = 6 - prefix.length;
  if (width < 1 || numberPart.length !== width) return null;
  return { prefix, width, number: Number(numberPart) };
};

const isAutoSeriesCode = (code) => {
  const parsed = parseAutoCode(code);
  if (!parsed) return false;
  if (parsed.prefix.length === 1) return parsed.width === 5;
  return parsed.prefix.startsWith('Z');
};

const buildNextAutoCode = (latestCode) => {
  if (!latestCode) return 'A00001';
  const parsed = parseAutoCode(latestCode);
  if (!parsed) return 'A00001';
  const maxNumber = (10 ** parsed.width) - 1;
  if (parsed.number < maxNumber) {
    return `${parsed.prefix}${String(parsed.number + 1).padStart(parsed.width, '0')}`;
  }
  const nextPrefix = getNextPrefix(parsed.prefix);
  const nextWidth = 6 - nextPrefix.length;
  if (nextWidth < 1) throw new ServerError('INVALID_DATA', 'Barcode series limit reached');
  return `${nextPrefix}${String(1).padStart(nextWidth, '0')}`;
};

module.exports = {
  parseAutoCode,
  isAutoSeriesCode,
  buildNextAutoCode,
};
