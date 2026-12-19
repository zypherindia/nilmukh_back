-- migrate:up

DROP TRIGGER IF EXISTS handle_barcode_insert_trigger ON public.barcodes;
DROP FUNCTION IF EXISTS public.handle_barcode_insert();

CREATE OR REPLACE FUNCTION public.handle_barcode_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.serial_number := (SELECT COALESCE(max(serial_number), 0) + 1 FROM barcodes);
    RETURN NEW;
END;
$$;

CREATE TRIGGER handle_barcode_insert_trigger
BEFORE INSERT ON public.barcodes
FOR EACH ROW
EXECUTE FUNCTION public.handle_barcode_insert();

-- migrate:down

DROP TRIGGER IF EXISTS handle_barcode_insert_trigger ON public.barcodes;
DROP FUNCTION IF EXISTS public.handle_barcode_insert();

CREATE OR REPLACE FUNCTION public.handle_barcode_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.serial_number := (SELECT COALESCE(max(serial_number), 0) + 1 FROM barcodes);
    NEW.code := lpad(NEW.serial_number::text, 6, '0');
    RETURN NEW;
END;
$$;

CREATE TRIGGER handle_barcode_insert_trigger
BEFORE INSERT ON public.barcodes
FOR EACH ROW
EXECUTE FUNCTION public.handle_barcode_insert();
