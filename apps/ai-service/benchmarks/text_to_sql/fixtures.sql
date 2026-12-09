CREATE TABLE customers (
    id integer PRIMARY KEY,
    name text NOT NULL,
    region text NOT NULL,
    signup_date date NOT NULL
);
CREATE TABLE products (
    id integer PRIMARY KEY,
    name text NOT NULL,
    category text NOT NULL,
    list_price numeric(8, 2) NOT NULL
);
CREATE TABLE orders (
    id integer PRIMARY KEY,
    customer_id integer NOT NULL REFERENCES customers (id),
    ordered_on date NOT NULL,
    shipped_on date,
    status text NOT NULL
);
CREATE TABLE order_items (
    order_id integer NOT NULL REFERENCES orders (id),
    product_id integer NOT NULL REFERENCES products (id),
    quantity integer NOT NULL,
    unit_price numeric(8, 2) NOT NULL,
    PRIMARY KEY (order_id, product_id)
);

INSERT INTO customers VALUES
    (11, 'Asha', 'North', '2024-11-12'),
    (13, 'Ben', 'West', '2025-01-01'),
    (17, 'Chloe', 'South', '2025-01-14'),
    (19, 'Dev', 'North', '2024-06-03'),
    (23, 'Emi', 'West', '2025-02-12'),
    (29, 'Flo', 'South', '2025-03-10'),
    (31, 'Gia', 'East', '2024-12-01'),
    (37, 'Asha', 'West', '2025-02-20');
INSERT INTO products VALUES
    (101, 'Notebook', 'Stationery', 7.50),
    (103, 'Pen Set', 'Stationery', 12.00),
    (107, 'Lamp', 'Office', 40.00),
    (109, 'Stand', 'Office', 25.00),
    (113, 'Bottle', 'Travel', 20.00),
    (127, 'Pouch', 'Travel', 10.00),
    (131, 'Calendar', 'Stationery', 12.00),
    (137, 'Bag', 'Travel', 34.00);
INSERT INTO orders VALUES
    (201, 11, '2024-12-31', '2025-01-01', 'completed'),
    (203, 11, '2025-01-01', '2025-01-03', 'completed'),
    (207, 13, '2025-01-03', NULL, 'pending'),
    (209, 17, '2025-01-10', '2025-01-10', 'completed'),
    (211, 11, '2025-01-10', '2025-01-15', 'completed'),
    (213, 19, '2025-01-31', NULL, 'cancelled'),
    (215, 23, '2025-02-12', '2025-02-15', 'completed'),
    (217, 11, '2025-02-01', NULL, 'pending'),
    (219, 13, '2025-02-19', '2025-02-23', 'completed'),
    (221, 17, '2025-03-01', NULL, 'pending'),
    (223, 29, '2025-03-12', '2025-03-13', 'completed'),
    (225, 37, '2025-03-14', '2025-03-16', 'completed'),
    (227, 11, '2025-03-16', '2025-03-18', 'completed'),
    (229, 23, '2025-04-01', NULL, 'pending');
INSERT INTO order_items VALUES
    (201, 101, 2, 6.50), (201, 107, 1, 40.00),
    (203, 101, 3, 7.00), (203, 103, 1, 12.00),
    (207, 109, 2, 25.00), (207, 113, 1, 19.00),
    (209, 103, 2, 11.00), (209, 113, 3, 17.50),
    (211, 107, 1, 39.00), (211, 109, 2, 23.00), (211, 101, 1, 7.50),
    (213, 127, 2, 10.00), (213, 137, 1, 32.00),
    (215, 107, 2, 39.50), (215, 113, 1, 19.00),
    (217, 103, 1, 10.00),
    (219, 101, 5, 6.00), (219, 127, 1, 9.00),
    (221, 137, 1, 33.00),
    (223, 113, 2, 19.50), (223, 109, 1, 25.00),
    (225, 107, 1, 38.00), (225, 103, 2, 12.00),
    (227, 109, 2, 24.00), (227, 127, 4, 8.00),
    (229, 101, 1, 7.50);
