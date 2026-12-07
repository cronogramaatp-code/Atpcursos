-- Remove artificial aggregate limits without removing the file-size or immutability guards.
DROP TRIGGER IF EXISTS product_files_insert_draft_guard;
DROP TRIGGER IF EXISTS product_files_update_draft_guard;
DROP TRIGGER IF EXISTS product_publish_require_pdfs;
CREATE TRIGGER product_files_insert_draft_guard BEFORE INSERT ON product_files
BEGIN
 SELECT RAISE(ABORT,'PDF files require draft product')
 WHERE COALESCE((SELECT status FROM products WHERE id=NEW.product_id),'')<>'draft';
 SELECT RAISE(ABORT,'PDF file size limit 50 MB')
 WHERE NEW.size_bytes<0 OR NEW.size_bytes>52428800;
END;
CREATE TRIGGER product_files_update_draft_guard BEFORE UPDATE ON product_files
BEGIN
 SELECT RAISE(ABORT,'PDF files immutable after publication')
 WHERE COALESCE((SELECT status FROM products WHERE id=OLD.product_id),'')<>'draft'
 OR COALESCE((SELECT status FROM products WHERE id=NEW.product_id),'')<>'draft'
 OR NEW.product_id<>OLD.product_id;
 SELECT RAISE(ABORT,'PDF file size limit 50 MB')
 WHERE NEW.size_bytes<0 OR NEW.size_bytes>52428800;
END;
CREATE TRIGGER product_publish_require_pdfs BEFORE UPDATE OF status ON products
WHEN OLD.status='draft' AND NEW.status='published'
BEGIN
 SELECT RAISE(ABORT,'Cannot publish without PDF files')
 WHERE NOT EXISTS (SELECT 1 FROM product_files WHERE product_id=OLD.id);
END;
-- Use the immutable order snapshot, not the live catalogue or browser clock.
-- First PDF (and single PDF purchases) is available when payment is confirmed.
-- Last PDF in every multi-file order item is locked for seven full 24-hour days.
CREATE VIEW IF NOT EXISTS bundle_release_schedule AS
SELECT file_id,order_id,
 CAST(strftime('%s',paid_at) AS INTEGER) +
 CASE WHEN n=1 OR position=0 THEN 0
 ELSE 86400*((7*position+n-2)/(n-1)) END AS release_at
FROM (
 SELECT f.id AS file_id,i.order_id,o.paid_at,f.position,
 COUNT(*) OVER (PARTITION BY f.order_item_id) AS n
 FROM order_item_files f JOIN order_items i ON i.id=f.order_item_id
 JOIN orders o ON o.id=i.order_id
);
