const ServerError = require('@/utils/serverError');

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function normalizeGstNumber(value) {
  const raw = String(value || '').replace(/[\s-]/g, '').toUpperCase();
  return raw || null;
}

function normalizeCompanyName(value) {
  const raw = String(value || '').trim().replace(/\s+/g, ' ');
  return raw || null;
}

function parseGstDetails({ is_gst, gst_number, company_name }) {
  const isGst = is_gst === true || is_gst === 'true' || is_gst === 1 || is_gst === '1';
  if (!isGst) {
    return { is_gst: false, gst_number: null, company_name: null };
  }

  const gstNumber = normalizeGstNumber(gst_number);
  const companyName = normalizeCompanyName(company_name);

  if (!companyName) {
    throw new ServerError('INVALID_DATA', 'Enter company name for GST billing.');
  }
  if (!gstNumber) {
    throw new ServerError('INVALID_DATA', 'Enter GST number for GST billing.');
  }
  if (!GSTIN_RE.test(gstNumber)) {
    throw new ServerError('INVALID_DATA', 'Enter a valid 15-character GSTIN.');
  }

  return { is_gst: true, gst_number: gstNumber, company_name: companyName };
}

module.exports = {
  GSTIN_RE,
  normalizeGstNumber,
  normalizeCompanyName,
  parseGstDetails,
};
