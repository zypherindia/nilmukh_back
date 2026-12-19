const Joi = require('joi');
const Database = require('@/service/database');
const ServerError = require('@/utils/serverError');
const Schema = require('@/config/validationSchema');
const OrderService = require('./order.service');
const { lineStockUnits } = require('./orderInventoryUnits');
const { notifyActivity } = require('@/service/whatsappActivityNotify');

exports.validationSchema = {
    params: Joi.object({
        store_id: Schema.uuid().required(),
    }),
    body: Joi.object({
        party_id: Schema.uuid().required(),
        date: Joi.date().iso().required(),
        products: Joi.array().items(
            Joi.object({
                id: Schema.uuid().required(),
                barcode_id: Schema.uuid().allow(null).optional(),
                box: Joi.number().min(0).required(),
                box_quantity: Joi.number().min(0).required(),
                rate: Joi.number().min(0).required(),
                discount: Joi.number().min(0).max(100).default(0),
                remark: Joi.string().max(1000).allow(''),
            })
        ).min(1).required(),
        discount: Joi.number().min(0).max(100).default(0),
        cash_discount: Joi.number().min(0).default(0),
        tax: Joi.number().min(0).default(0),
        remark: Joi.string().max(1000).allow(''),
        status: Joi.string()
            .valid('accept', 'reject', 'pending', 'processing', 'out_for_delivery', 'delivered', 'cancelled')
            .default('accept'),
        type: Joi.string().default('sale'),
    }),
};

function calculateOrderItems(products) {
    return products.map((product) => {
        const box = Number(product.box) || 0;
        const box_quantity = Number(product.box_quantity) || 0;
        const total_quantity = box * box_quantity;
        const rate = Number(product.rate) || 0;
        const lineTotal = (rate - (rate * product.discount) / 100) * total_quantity;

        return {
            product_id: product.id,
            barcode_id: product.barcode_id || null,
            box,
            box_quantity,
            total_quantity,
            rate,
            discount: product.discount,
            total: lineTotal,
            remark: product.remark || '',
        };
    });
}

function calculateOrderTotals(items, discount, cash_discount, tax) {
    const subTotal = items.reduce((acc, item) => acc + item.total, 0);

    const percentageDiscountAmount = subTotal * (discount / 100);
    const afterDiscount = subTotal - percentageDiscountAmount - cash_discount;

    if (afterDiscount < 0) {
        throw new ServerError('ERROR', 'Total amount cannot be negative');
    }

    const taxAmount = afterDiscount * (tax / 100);
    const total = afterDiscount + taxAmount;

    return { subTotal, total };
}

exports.controller = async (req, res, next) => {
    const { store_id } = req.params;

    const {
        party_id,
        payment_method, // ✅ NOW INCLUDED
        date,
        products,
        discount = 0,
        cash_discount = 0,
        tax = 0,
        remark,
        status,
        type,
    } = req.body;

    const db = await Database.getConnection();

    try {
        req.user.permissionCheck(store_id, 'transaction.create');
        const requestedStatus = OrderService.normalizeStatusForStorage(status || 'accept');

        let order;

        try {
            await db.query('BEGIN');

            const normalizedProducts = products.map((p) => ({
                id: p.id,
                barcode_id: p.barcode_id || null,
                box: Number(p.box) || 0,
                box_quantity: Number(p.box_quantity) || 0,
                rate: Number(p.rate) || 0,
                discount: Number(p.discount || 0),
                remark: p.remark || '',
            }));

            const uniqueProductIds = [...new Set(normalizedProducts.map(p => p.id))];

            // Lock inventory rows (stock + booked)
            const inventoryRows = await db.queryAll(`
                SELECT product_id, COALESCE(stock, 0) AS stock, COALESCE(booked, 0) AS booked
                FROM inventories
                WHERE store_id = $1
                AND product_id = ANY($2)
                FOR UPDATE
            `, [store_id, uniqueProductIds]);

            if (inventoryRows.length !== uniqueProductIds.length) {
                throw new ServerError('ERROR', 'One or more products not found in inventory');
            }

            const inventoryMap = {};
            inventoryRows.forEach((row) => {
                inventoryMap[row.product_id] = {
                    stock: Number(row.stock) || 0,
                    booked: Number(row.booked) || 0,
                };
            });

            const productQuantityMap = {};
            normalizedProducts.forEach((p) => {
                const units = lineStockUnits(p);
                productQuantityMap[p.id] = (productQuantityMap[p.id] || 0) + units;
            });

            for (const productId of uniqueProductIds) {
                const need = productQuantityMap[productId] || 0;
                const { stock, booked } = inventoryMap[productId] || { stock: 0, booked: 0 };
                const available = stock - booked;
                if (need > available) {
                    throw new ServerError('ERROR', `Insufficient stock for product ${productId}`);
                }
            }

            const orderItems = calculateOrderItems(normalizedProducts);
            const { subTotal, total } = calculateOrderTotals(
                orderItems,
                discount,
                cash_discount,
                tax
            );

            const order_number = await OrderService.getNextRootOrderNumber(db, store_id);

            order = await db.namedQueryOne(`
                INSERT INTO orders
                (
                    order_number,
                    store_id,
                    party_id,
                    payment_method,
                    date,
                    subtotal,
                    discount,
                    total_amount,
                    remark,
                    status,
                    type,
                    "from",
                    sale_bill
                )
                VALUES
                (
                    $order_number,
                    $store_id,
                    $party_id,
                    $payment_method,
                    $date,
                    $subtotal,
                    $discount,
                    $total_amount,
                    $remark,
                    $status,
                    $type,
                    'web',
                    false
                )
                RETURNING *
            `, {
                order_number,
                store_id,
                party_id,
                payment_method: "cash", // ✅ PASSED
                date: date || new Date().toISOString(),
                subtotal: subTotal,
                discount,
                total_amount: total,
                remark: remark || '',
                status: requestedStatus,
                type: type || 'sale',
            });

            const order_id = order.id;

            const pm = Database.parameter();
            const orderItemsValues = orderItems.map(item => `(
                ${pm.i(order_id)},
                ${pm.i(item.product_id)},
                ${pm.i(item.barcode_id)},
                ${pm.i(item.box)}::numeric,
                ${pm.i(item.box_quantity)}::numeric,
                ${pm.i(item.total_quantity)}::numeric,
                ${pm.i(item.rate)}::numeric,
                ${pm.i(item.discount)}::numeric,
                ${pm.i(item.total)}::numeric,
                ${pm.i(item.remark)}
            )`);

            if (orderItemsValues.length > 0) {
                await db.queryAll(`
                    INSERT INTO order_items
                    (order_id, product_id, barcode_id, box, box_quantity, total_quantity, rate, discount, total, remark)
                    VALUES ${orderItemsValues.join(',')}
                `, pm.values);
            }

            const BOOKED_STATUSES = ['accept', 'out_for_delivery'];

            if (BOOKED_STATUSES.includes(requestedStatus)) {
                await OrderService.inventoryBookForOrder(db, order_id);
            }

            await db.query('COMMIT');

        } catch (error) {
            await db.query('ROLLBACK');
            throw error;
        }

        notifyActivity({
            storeId: store_id,
            module: 'order',
            action: 'create',
            actorUserId: req.user.id,
            entityId: order.id,
            summary: {
                label: order.status,
                serial: order.order_number,
                amount: order.total_amount,
            },
        }).catch(() => {});

        res.status(201).json(order);

    } catch (error) {
        next(error);
    } finally {
        db.release();
    }
};