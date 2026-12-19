const Joi = require('joi');

const specificationItemSchema = Joi.object({
  specification_name: Joi.string().min(1).max(255).required(),
  specification_value: Joi.string().min(1).required(),
});

exports.specificationsValidationSchema = Joi.array()
  .items(specificationItemSchema)
  .default([]);

exports.normalizeSpecifications = (specifications) => {
  if (!Array.isArray(specifications)) return [];

  return specifications
    .map((spec) => ({
      specification_name: String(
        spec?.specification_name ?? spec?.label ?? '',
      ).trim(),
      specification_value: String(
        spec?.specification_value ?? spec?.value ?? '',
      ).trim(),
    }))
    .filter((spec) => spec.specification_name && spec.specification_value);
};

exports.specificationsToJson = (specifications) => JSON.stringify(
  exports.normalizeSpecifications(specifications),
);
