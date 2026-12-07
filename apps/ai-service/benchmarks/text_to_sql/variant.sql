-- Change membership, dates, prices, ties, and the customers/products with no activity.
UPDATE customers SET region = 'East' WHERE id = 17;
UPDATE customers SET signup_date = '2024-12-28' WHERE id = 13;
UPDATE products SET category = 'Office', list_price = 32 WHERE id = 137;
UPDATE products SET list_price = 25 WHERE id = 107;
UPDATE orders SET status = 'completed', shipped_on = '2025-01-06' WHERE id = 207;
UPDATE orders SET status = 'cancelled', shipped_on = NULL WHERE id IN (215, 225);
UPDATE orders SET status = 'cancelled', shipped_on = NULL WHERE id = 211;
UPDATE orders SET ordered_on = '2025-03-31', shipped_on = NULL WHERE id = 229;
UPDATE order_items SET quantity = 7, unit_price = 11.50 WHERE order_id = 219 AND product_id = 127;
DELETE FROM order_items WHERE product_id = 113;
INSERT INTO customers VALUES (41, 'Hugo', 'North', '2025-01-31');
INSERT INTO orders VALUES
    (233, 31, '2025-02-01', '2025-02-03', 'completed'),
    (239, 41, '2025-02-01', '2025-02-04', 'completed');
INSERT INTO order_items VALUES (233, 131, 3, 9.50), (239, 109, 4, 21.25);
