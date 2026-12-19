-- migrate:up

-- Remove previous structure if this migration was applied before
DROP TRIGGER IF EXISTS update_role_wise_store_permissions_in_session_trigger ON public.role_wise_store_permissions;
DROP TRIGGER IF EXISTS update_user_store_wise_role_permission_in_session_trigger ON public.user_store_wise_role_permission;
DROP FUNCTION IF EXISTS public.update_role_wise_store_permissions_in_session();
DROP FUNCTION IF EXISTS public.update_user_store_wise_role_permission_in_session();
DROP TABLE IF EXISTS public.role_wise_store_permissions;
DROP TABLE IF EXISTS public.user_store_wise_role_permission;
DROP TABLE IF EXISTS public.role_permissions;
DROP TABLE IF EXISTS public.permissions;
DROP TABLE IF EXISTS public.role;

-- 1) role
CREATE TABLE public.role (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(100) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT pk_role PRIMARY KEY (id),
    CONSTRAINT uk_role_name UNIQUE (name)
);

-- 2) permissions (catalog)
CREATE TABLE public.permissions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    description text,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT uq_permissions_name UNIQUE (name),
    CONSTRAINT fk_permissions_created_by FOREIGN KEY (created_by) REFERENCES public.users(id),
    CONSTRAINT fk_permissions_updated_by FOREIGN KEY (updated_by) REFERENCES public.users(id)
);

-- 3) role_permissions (which permissions each role has)
CREATE TABLE public.role_permissions (
    role_id uuid NOT NULL,
    permission_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT pk_role_permissions PRIMARY KEY (role_id, permission_id),
    CONSTRAINT fk_role_permissions_role_id FOREIGN KEY (role_id) REFERENCES public.role(id) ON DELETE CASCADE,
    CONSTRAINT fk_role_permissions_permission_id FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE CASCADE
);

-- 4) user_store_wise_role_permission (user + store + role + store-specific permissions)
CREATE TABLE public.user_store_wise_role_permission (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    store_id uuid NOT NULL,
    role_id uuid NOT NULL,
    permissions text[] NOT NULL DEFAULT '{}'::text[],
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT pk_user_store_wise_role_permission PRIMARY KEY (id),
    CONSTRAINT uk_uswrp_user_store UNIQUE (user_id, store_id),
    CONSTRAINT fk_uswrp_user_id FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE,
    CONSTRAINT fk_uswrp_store_id FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE CASCADE,
    CONSTRAINT fk_uswrp_role_id FOREIGN KEY (role_id) REFERENCES public.role(id)
);

CREATE INDEX idx_uswrp_user_id ON public.user_store_wise_role_permission (user_id);
CREATE INDEX idx_uswrp_store_id ON public.user_store_wise_role_permission (store_id);
CREATE INDEX idx_uswrp_role_id ON public.user_store_wise_role_permission (role_id);
CREATE INDEX idx_role_permissions_permission_id ON public.role_permissions (permission_id);

-- Seed roles
INSERT INTO public.role (name, description) VALUES
    ('manager', 'Store manager'),
    ('scanner', 'Barcode / order scanner');

-- Seed permissions (name = permission key e.g. product.read)
INSERT INTO public.permissions (name) VALUES
    ('product.read'),
    ('product.create'),
    ('product.update'),
    ('inventory.read'),
    ('inventory.transaction.read'),
    ('inventory.create'),
    ('inventory.update'),
    ('inventory.delete'),
    ('party.client.read'),
    ('party.client.create'),
    ('party.client.update'),
    ('party.client.delete'),
    ('party.client.search'),
    ('party.supplier.read'),
    ('party.supplier.create'),
    ('party.supplier.update'),
    ('party.supplier.delete'),
    ('party.supplier.search'),
    ('party.store.read'),
    ('party.store.create'),
    ('party.store.update'),
    ('party.store.delete'),
    ('party.store.search'),
    ('transaction.read'),
    ('transaction.create'),
    ('transaction.update'),
    ('transaction.delete'),
    ('bill.verify.read'),
    ('bill.verify.update'),
    ('store.account'),
    ('note.create'),
    ('note.read'),
    ('note.update'),
    ('note.delete'),
    ('reminder.create'),
    ('reminder.read'),
    ('reminder.update'),
    ('reminder.delete'),
    ('stockTransfer.create'),
    ('stockTransfer.read'),
    ('stockTransfer.update'),
    ('stockTransfer.delete'),
    ('store.profile'),
    ('employee.read'),
    ('employee.create'),
    ('employee.update'),
    ('employee.delete'),
    ('purchasePrice.read'),
    ('user.update'),
    ('user.read'),
    ('user.create'),
    ('user.delete'),
    ('order.create'),
    ('order.read'),
    ('order.update'),
    ('order.delete'),
    ('party.temp_link.read'),
    ('party.temp_link.create'),
    ('party.temp_link.update'),
    ('party.temp_link.delete'),
    ('sale.read'),
    ('sale.create'),
    ('sale.update'),
    ('sale.delete'),
    ('purchase.read'),
    ('purchase.create'),
    ('purchase.update'),
    ('purchase.delete'),
    ('sale_return.read'),
    ('sale_return.create'),
    ('sale_return.update'),
    ('sale_return.delete'),
    ('purchase_return.read'),
    ('purchase_return.create'),
    ('purchase_return.update'),
    ('purchase_return.delete'),
    ('category.read'),
    ('category.create'),
    ('category.update'),
    ('category.delete'),
    ('product_unit.read'),
    ('product_unit.create'),
    ('product_unit.update'),
    ('product_unit.delete');

-- role_permissions: empty at migrate; assign when creating/editing a role in admin

-- Migrate legacy user_permissions → user + store + role + per-store permissions
INSERT INTO public.user_store_wise_role_permission (user_id, store_id, role_id, permissions)
SELECT
    up.user_id,
    up.store_id,
    r.id,
    COALESCE(up.permissions, '{}'::text[])
FROM public.user_permissions up
INNER JOIN public.users u ON u.id = up.user_id
INNER JOIN public.role r ON r.name = COALESCE(NULLIF(TRIM(u.type), ''), 'manager')
ON CONFLICT (user_id, store_id) DO UPDATE
SET role_id = EXCLUDED.role_id,
    permissions = EXCLUDED.permissions,
    updated_at = CURRENT_TIMESTAMP;

-- Keep active sessions in sync when assignments change
CREATE OR REPLACE FUNCTION public.update_user_store_wise_role_permission_in_session() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE sessions SET
    permissions = (
      SELECT COALESCE(array_agg(store_perm ORDER BY store_perm->>'store_id'), '{}'::jsonb[])
      FROM (
        SELECT jsonb_build_object(
          'store_id', uwr.store_id,
          'permissions', COALESCE(
            (SELECT array_agg(x ORDER BY x) FROM unnest(uwr.permissions) AS x),
            '{}'::text[]
          )
        ) AS store_perm
        FROM user_store_wise_role_permission uwr
        WHERE uwr.user_id = COALESCE(NEW.user_id, OLD.user_id)
      ) s
    )
  WHERE user_id = COALESCE(NEW.user_id, OLD.user_id)
    AND is_deleted = false
    AND expires_at > now();

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER update_user_store_wise_role_permission_in_session_trigger
    AFTER INSERT OR DELETE OR UPDATE ON public.user_store_wise_role_permission
    FOR EACH ROW EXECUTE FUNCTION public.update_user_store_wise_role_permission_in_session();

-- migrate:down

DROP TRIGGER IF EXISTS update_user_store_wise_role_permission_in_session_trigger ON public.user_store_wise_role_permission;
DROP FUNCTION IF EXISTS public.update_user_store_wise_role_permission_in_session();
DROP TABLE IF EXISTS public.user_store_wise_role_permission;
DROP TABLE IF EXISTS public.role_permissions;
DROP TABLE IF EXISTS public.permissions;
DROP TABLE IF EXISTS public.role;
