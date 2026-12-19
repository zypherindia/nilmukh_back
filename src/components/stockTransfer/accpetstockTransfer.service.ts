export type PassedTransferProductPricing = {
  product_id: string;
  purchase_price: number;
  resailer_price: number;
  wholes_saller_price: number;
  retailer_price: number;
};

/**
 * Helper (not currently imported by runtime JS) to attach/update receiver-store
 * pricing for ONLY the products that exist in the stock transfer.
 */
export async function attachReceiverStoreProductPricing(
  db: any,
  receiverStoreId: string,
  userId: string,
  transferProductIds: string[],
  passedProducts: PassedTransferProductPricing[],
) {
  if (!userId) {
    throw new Error('userId is required to set created_by and updated_by');
  }

  const transferSet = new Set(transferProductIds);
  const passedSet = new Set(passedProducts.map((p) => p.product_id));

  // Avoid iterating Sets directly (downlevelIteration TS lint).
  const missingIds = transferProductIds.filter((id) => !passedSet.has(id));
  const extraIds = passedProducts.map((p) => p.product_id).filter((id) => !transferSet.has(id));

  if (missingIds.length > 0 || extraIds.length > 0) {
    const unique = (arr: string[]) => {
      const seen: Record<string, boolean> = {};
      const out: string[] = [];
      for (const id of arr) {
        if (!seen[id]) {
          seen[id] = true;
          out.push(id);
        }
      }
      return out;
    };

    // Keep it generic; your JS layer should map this into ServerError response.
    throw Object.assign(new Error('Provided product_ids must match stock transfer items exactly'), {
      missing_product_ids: unique(missingIds),
      extra_product_ids: unique(extraIds),
    });
  }

  for (const p of passedProducts) {
    await db.query(
      `
      INSERT INTO product_store_details (
        product_id, store_id,
        purchase_price, purchase_fifo_rate,
        price,
        wholes_saller_price, retailer_price, resailer_price,
        is_active, created_by, updated_by
      )
      VALUES (
        $1, $2,
        $3, $3,
        $6,
        $4, $6, $5,
        true, $7, $7
      )
      ON CONFLICT (product_id, store_id) DO UPDATE SET
        purchase_price = EXCLUDED.purchase_price,
        purchase_fifo_rate = EXCLUDED.purchase_fifo_rate,
        price = EXCLUDED.price,
        wholes_saller_price = EXCLUDED.wholes_saller_price,
        retailer_price = EXCLUDED.retailer_price,
        resailer_price = EXCLUDED.resailer_price,
        updated_by = EXCLUDED.updated_by,
        updated_at = CURRENT_TIMESTAMP,
        is_active = true
      `,
      [
        p.product_id,
        receiverStoreId,
        p.purchase_price,
        p.wholes_saller_price,
        p.resailer_price,
        p.retailer_price,
        userId,
      ],
    );
  }
}

