-- اشتريلي: preserve the customer-approved purchase limit/substitute
-- separately from the latest proposal, so a further over-limit proposal
-- (and its rejection) cannot erase the earlier approval.
ALTER TABLE orders ADD COLUMN approved_purchase_limit REAL
  CHECK(approved_purchase_limit IS NULL OR approved_purchase_limit >= 0);
ALTER TABLE orders ADD COLUMN approved_substitute_text TEXT;
UPDATE orders
SET approved_purchase_limit = actual_purchase_amount,
    approved_substitute_text = substitute_text
WHERE price_approval_status = 'approved'
  AND actual_purchase_amount IS NOT NULL;
