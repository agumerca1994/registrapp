"""Las tablas del negocio (tenants con `kind='business'`).

Viven aparte de las del hogar a propósito: si algún día el negocio se separa en
otra instalación, es copiar estas tablas por `tenant_id`. Ver la sección
"Negocio" de CLAUDE.md.
"""
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import (
    Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, LargeBinary, Numeric, String,
    UniqueConstraint, func, text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base

PAYEE_KIND_SUPPLIER = "proveedor"
PAYEE_KIND_EMPLOYEE = "empleado"
PAYEE_KIND_OTHER = "otro"
PAYEE_KINDS = (PAYEE_KIND_SUPPLIER, PAYEE_KIND_EMPLOYEE, PAYEE_KIND_OTHER)


class Payee(Base):
    """A quién le paga un negocio: proveedor, empleado u otro.

    Un empleado de esta tabla es alguien a quien se le paga un sueldo, no una
    cuenta de la app: el rol "empleado" de un usuario es otra cosa (qué puede
    ver), y las dos pueden no coincidir.
    """
    __tablename__ = "payees"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name_key", name="uq_payees_tenant_name"),
        CheckConstraint("kind IN ('proveedor', 'empleado', 'otro')", name="ck_payees_kind"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    # El nombre plegado (services/search.fold_text): "Verdulería" y
    # "verduleria" son el mismo proveedor.
    name_key: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(12), default=PAYEE_KIND_SUPPLIER)
    # La categoría que se propone al elegirlo: a Juan se le pagan sueldos.
    default_category_id: Mapped[int | None] = mapped_column(
        ForeignKey("expense_categories.id", ondelete="SET NULL"), nullable=True
    )
    notes: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # No se borra: se archiva, y los gastos viejos conservan a quién se pagó.
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


PRODUCT_KIND_RESALE = "reventa"
PRODUCT_KIND_MADE = "elaborado"
PRODUCT_KINDS = (PRODUCT_KIND_RESALE, PRODUCT_KIND_MADE)
PRODUCT_UNITS = ("unidad", "porcion", "kg")
# Cómo se le pone precio: por su costo (las listas le suman su margen) o con un
# precio de venta propio, que vale en todas las listas salvo un precio fijo de
# la lista. Lo de reventa siempre va por costo.
PRICING_COST = "costo"
PRICING_PRICE = "precio"
PRICINGS = (PRICING_COST, PRICING_PRICE)


class Product(Base):
    """Lo que vende un negocio. `reventa` entra con la compra (12 Coca-Cola);
    `elaborado` lo produce (porciones) y su materia prima es gasto directo."""
    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name_key", name="uq_products_tenant_name"),
        CheckConstraint("kind IN ('reventa', 'elaborado')", name="ck_products_kind"),
        CheckConstraint("pricing IN ('costo', 'precio')", name="ck_products_pricing"),
        # Un código de barras nombra un solo producto del negocio. Parcial: la
        # mayoría de los productos (lo elaborado) no tiene código.
        Index(
            "uq_products_tenant_barcode", "tenant_id", "barcode", unique=True,
            postgresql_where=text("barcode IS NOT NULL"),
            sqlite_where=text("barcode IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    name_key: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(10), default=PRODUCT_KIND_MADE)
    unit: Mapped[str] = mapped_column(String(10), default="unidad")
    # Lo que le cuesta al negocio. El precio de venta sale de cada lista de
    # precios (`price_lists`): el costo más su margen, o un precio fijo.
    cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    pricing: Mapped[str] = mapped_column(String(6), default=PRICING_COST, server_default=PRICING_COST)
    # El precio de venta propio, con `pricing = 'precio'` (un elaborado).
    price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    # Hasta cuándo se revisó el costo contra las compras: "Dejar así" en el
    # aviso de una compra con otro costo lo corre a ahora.
    cost_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    track_stock: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    min_stock: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    # El código del envase (EAN/UPC) o uno propio: lo que lee el escáner para
    # cargar stock o vender. Guardado sin espacios.
    barcode: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # El color de sus barras en Inicio ("#rrggbb"): se elige al azar al crearlo,
    # distinto de los que ya tienen los otros productos del negocio.
    color: Mapped[str | None] = mapped_column(String(7), nullable=True)
    # Sube con cada foto nueva (NULL = sin foto). Va en la URL de la foto, así el
    # navegador la guarda para siempre y una foto nueva es otra dirección.
    photo_rev: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # La lista de compras donde se repone (la última que se eligió para él).
    purchase_list_id: Mapped[int | None] = mapped_column(
        ForeignKey("purchase_lists.id", ondelete="SET NULL"), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    # No es columna: el precio en la lista predeterminada, que pone
    # `price_lists.attach_prices` antes de responder. Sin llamarla, None.
    sale_price = None  # sin anotación: una anotada sin Mapped[] rompe el mapeo


class PriceList(Base):
    """Una lista de precios: el costo de cada producto más un margen,
    redondeado hacia arriba. Un producto puede tener en una lista un precio fijo
    o quedar afuera (`PriceListItem`). Una sola es la predeterminada del negocio."""
    __tablename__ = "price_lists"
    __table_args__ = (
        UniqueConstraint("tenant_id", "name_key", name="uq_price_lists_tenant_name"),
        Index(
            "uq_price_lists_tenant_default", "tenant_id", unique=True,
            postgresql_where=text("is_default"), sqlite_where=text("is_default"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    name_key: Mapped[str] = mapped_column(String(120))
    # Sobre el costo: 60 = costo × 1,6.
    markup_pct: Mapped[Decimal] = mapped_column(Numeric(7, 2), default=Decimal(0), server_default="0")
    # Hacia arriba, al múltiplo de esto (10, 50, 100). 0 = al centavo.
    rounding: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    # El catálogo de la lista: un link público que no se puede adivinar (NULL =
    # no se comparte). Cambiarlo mata el link viejo.
    catalog_token: Mapped[str | None] = mapped_column(String(32), nullable=True, unique=True)
    # A qué WhatsApp mandan los pedidos que se arman en el catálogo (+dígitos).
    catalog_phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class PriceListItem(Base):
    """La excepción de un producto en una lista: un precio fijo, o afuera."""
    __tablename__ = "price_list_items"

    price_list_id: Mapped[int] = mapped_column(ForeignKey("price_lists.id", ondelete="CASCADE"), primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    excluded: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")


class PriceUpdate(Base):
    """Una actualización masiva ("+10% a lo de reventa"). Sus cambios quedan en
    `product_price_changes`, y deshacerla vuelve cada producto a lo de antes."""
    __tablename__ = "price_updates"

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    scope: Mapped[str] = mapped_column(String(12))  # todos | reventa | elaborado | seleccion
    mode: Mapped[str] = mapped_column(String(6))  # pct | monto
    value: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    count: Mapped[int] = mapped_column(Integer, default=0)
    undone_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class ProductPriceChange(Base):
    """El historial de precios de un producto: cada vez que cambia su costo o su
    precio de venta, a mano, en una actualización masiva o desde una compra."""
    __tablename__ = "product_price_changes"
    __table_args__ = (Index("ix_product_price_changes_product", "product_id", "created_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"))
    field: Mapped[str] = mapped_column(String(6))  # costo | precio | lista
    # Con field = "lista", el precio fijo del producto en esta lista.
    price_list_id: Mapped[int | None] = mapped_column(
        ForeignKey("price_lists.id", ondelete="CASCADE"), nullable=True)
    old_value: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    new_value: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    source: Mapped[str] = mapped_column(String(8))  # manual | masivo | compra
    update_id: Mapped[int | None] = mapped_column(
        ForeignKey("price_updates.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class ProductPhoto(Base):
    """La foto de un producto, ya achicada en el celular. En su propia tabla:
    listar productos no la arrastra, y la base la cubre en los backups."""
    __tablename__ = "product_photos"

    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    content: Mapped[bytes] = mapped_column(LargeBinary)
    mime: Mapped[str] = mapped_column(String(20))
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())


# Los medios con que arranca todo negocio, en el orden en que se muestran. La
# clave es lo que guarda `sale_payments.method`; un medio propio lleva una clave
# generada ("c" + hex), así renombrarlo no toca las ventas que ya lo usan.
DEFAULT_PAYMENT_METHODS = (
    ("efectivo", "Efectivo"), ("mercadopago", "Mercado Pago"), ("debito", "Débito"),
    ("credito", "Crédito"), ("transferencia", "Transferencia"), ("otro", "Otro"),
)


class PaymentMethod(Base):
    """Un medio de cobro del negocio. Los 6 de siempre se crean solos la primera
    vez que se piden; los propios ("Cuenta DNI", "MODO") los agrega el dueño.
    No se borran: se desactivan, y dejan de ofrecerse en la venta y el cierre,
    pero las ventas viejas los siguen nombrando."""
    __tablename__ = "payment_methods"
    __table_args__ = (
        UniqueConstraint("tenant_id", "key", name="uq_payment_methods_tenant_key"),
        UniqueConstraint("tenant_id", "label_key", name="uq_payment_methods_tenant_label"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    key: Mapped[str] = mapped_column(String(20))
    label: Mapped[str] = mapped_column(String(40))
    label_key: Mapped[str] = mapped_column(String(40))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


SALE_KIND_TICKET = "ticket"
SALE_KIND_CLOSE = "cierre"
# Las claves de los medios de siempre: lo que entienden el bot y el conector
# por nombre. Un negocio puede tener además los suyos (`PaymentMethod`).
PAYMENT_METHODS = tuple(key for key, _ in DEFAULT_PAYMENT_METHODS)


class Sale(Base):
    """Una venta (`ticket`) o el cierre del día (`cierre`: lo CONTADO por medio
    de pago). `total` es la suma de los pagos, nunca de las líneas: con un
    descuento, lo cobrado no es lo que suman los productos.

    Las ventas de un día entran al libro como un solo ingreso en la fuente
    "Ventas", recalculado desde cero en cada escritura (services/business/sales.py).
    """
    __tablename__ = "sales"
    __table_args__ = (
        CheckConstraint("kind IN ('ticket', 'cierre')", name="ck_sales_kind"),
        Index("ix_sales_tenant_date", "tenant_id", "sale_date"),
        # Los dos dialectos: sin `sqlite_where` los tests crearían índices
        # completos y rechazarían dos tickets del mismo día.
        Index(
            "uq_sales_close_per_day", "tenant_id", "sale_date", unique=True,
            postgresql_where=text("kind = 'cierre'"), sqlite_where=text("kind = 'cierre'"),
        ),
        Index(
            "uq_sales_client_ref", "tenant_id", "client_ref", unique=True,
            postgresql_where=text("client_ref IS NOT NULL"), sqlite_where=text("client_ref IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    sale_date: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(String(10), default=SALE_KIND_TICKET)
    total: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    source: Mapped[str] = mapped_column(String(20), default="app")
    client_ref: Mapped[str | None] = mapped_column(String(36), nullable=True)
    notes: Mapped[str | None] = mapped_column(String(500), nullable=True)
    # Con qué lista se vendió (la predeterminada si no se eligió otra). Lo
    # cobrado está en las líneas: cambiar la lista después no lo mueve.
    price_list_id: Mapped[int | None] = mapped_column(ForeignKey("price_lists.id", ondelete="SET NULL"), nullable=True)
    # A quién se le vendió (opcional). Con un pago `a_cuenta`, lo que debe.
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"), nullable=True, index=True)
    # Cuándo vence lo que quedó a cuenta (opcional).
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    # `selectin`: una venta casi nunca se lee sin su detalle, y una relación
    # perezosa leída al serializar es el MissingGreenlet de siempre.
    # `delete-orphan` y sin `passive_deletes`: los hijos los borra el ORM, igual
    # en Postgres que en el SQLite de los tests (que no aplica FKs). Al
    # reemplazarlos, el servicio vacía y hace flush ANTES de agregar los nuevos:
    # el flush inserta antes de borrar y chocaría con UNIQUE(sale_id, method).
    lines: Mapped[list["SaleLine"]] = relationship(
        order_by="SaleLine.position", lazy="selectin", cascade="all, delete-orphan"
    )
    payments: Mapped[list["SalePayment"]] = relationship(
        order_by="SalePayment.id", lazy="selectin", cascade="all, delete-orphan"
    )


class SaleLine(Base):
    """Qué se vendió: un producto del catálogo o un texto libre."""
    __tablename__ = "sale_lines"
    __table_args__ = (
        CheckConstraint("qty > 0", name="ck_sale_lines_qty"),
        CheckConstraint("product_id IS NOT NULL OR description IS NOT NULL", name="ck_sale_lines_what"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    description: Mapped[str | None] = mapped_column(String(120), nullable=True)
    qty: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    position: Mapped[int] = mapped_column(Integer, default=0)


class SalePayment(Base):
    """Cómo se cobró. Una venta puede dividirse en varios medios."""
    __tablename__ = "sale_payments"
    __table_args__ = (
        UniqueConstraint("sale_id", "method", name="uq_sale_payments_method"),
        CheckConstraint("amount > 0", name="ck_sale_payments_amount"),
        # Sin CHECK sobre `method`: puede ser un medio propio del negocio
        # (`payment_methods.key`). Lo valida services/business/payment_methods.
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    sale_id: Mapped[int] = mapped_column(ForeignKey("sales.id", ondelete="CASCADE"), index=True)
    method: Mapped[str] = mapped_column(String(20))
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))


STOCK_KIND_PURCHASE = "compra"
STOCK_KIND_PRODUCTION = "produccion"
STOCK_KIND_SALE = "venta"
STOCK_KIND_ADJUSTMENT = "ajuste"
STOCK_KIND_WASTE = "merma"
STOCK_KINDS = (STOCK_KIND_PURCHASE, STOCK_KIND_PRODUCTION, STOCK_KIND_SALE, STOCK_KIND_ADJUSTMENT, STOCK_KIND_WASTE)


class StockMovement(Base):
    """Una entrada o salida de stock. Stock = SUM(qty) por producto, con el
    signo en la cantidad (el patrón de `currency_operations.foreign_amount`).

    Sale de una compra (`expense_entry_id`), de una venta o del cierre
    (`sale_id`), o se carga a mano: producción, conteo (`ajuste`, con lo
    `counted_qty` que se contó) o merma. Ver services/business/stock.py.
    """
    __tablename__ = "stock_movements"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('compra', 'produccion', 'venta', 'ajuste', 'merma')", name="ck_stock_movements_kind",
        ),
        CheckConstraint(
            "(kind IN ('compra', 'produccion') AND qty > 0) OR (kind IN ('venta', 'merma') AND qty < 0) "
            "OR (kind = 'ajuste' AND qty <> 0)",
            name="ck_stock_movements_sign",
        ),
        CheckConstraint(
            "NOT (expense_entry_id IS NOT NULL AND sale_id IS NOT NULL)", name="ck_stock_movements_one_origin",
        ),
        Index("ix_stock_movements_tenant_product", "tenant_id", "product_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(12))
    qty: Mapped[Decimal] = mapped_column(Numeric(12, 3))
    movement_date: Mapped[date] = mapped_column(Date)
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    # Cuándo vence lo que entró (producción o ingreso). Opcional: un dato para
    # mostrar, que todavía no mueve nada solo.
    expires_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    counted_qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    expense_entry_id: Mapped[int | None] = mapped_column(
        ForeignKey("expense_entries.id", ondelete="CASCADE"), nullable=True, index=True
    )
    sale_id: Mapped[int | None] = mapped_column(
        ForeignKey("sales.id", ondelete="CASCADE"), nullable=True, index=True
    )
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    source: Mapped[str] = mapped_column(String(20), default="app")
    notes: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


# El "medio" de lo que queda a cuenta de un cliente. No es una fila de
# `payment_methods`: no es plata que entró, y nunca se ofrece en el cierre.
ACCOUNT_METHOD = "a_cuenta"


class Customer(Base):
    """Un cliente del negocio: a quién se le fía o se le lleva una cuenta
    corriente, y opcionalmente con qué lista se le vende. Lo que debe no se
    guarda: es lo que quedó `a_cuenta` en sus ventas menos lo que pagó."""
    __tablename__ = "customers"
    __table_args__ = (UniqueConstraint("tenant_id", "name_key", name="uq_customers_tenant_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    name_key: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    price_list_id: Mapped[int | None] = mapped_column(
        ForeignKey("price_lists.id", ondelete="SET NULL"), nullable=True)
    notes: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # No se borra: se archiva, y sus ventas conservan a quién se vendió.
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class CustomerPayment(Base):
    """Lo que un cliente pagó de su cuenta. Entra en la caja (y en el ingreso
    del día) el día que se cobra, no el de la venta."""
    __tablename__ = "customer_payments"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_customer_payments_amount"),
        Index("ix_customer_payments_tenant_date", "tenant_id", "pay_date"),
        Index(
            "uq_customer_payments_client_ref", "tenant_id", "client_ref", unique=True,
            postgresql_where=text("client_ref IS NOT NULL"), sqlite_where=text("client_ref IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"))
    customer_id: Mapped[int] = mapped_column(ForeignKey("customers.id"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    pay_date: Mapped[date] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    method: Mapped[str] = mapped_column(String(20))
    notes: Mapped[str | None] = mapped_column(String(255), nullable=True)
    client_ref: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class PurchaseList(Base):
    """Una lista de compras: lo que se le va a pedir a un proveedor o comprar en
    un lugar. Queda siempre: se pide, se vacía y se vuelve a llenar."""
    __tablename__ = "purchase_lists"
    __table_args__ = (UniqueConstraint("tenant_id", "name_key", name="uq_purchase_lists_tenant_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    name_key: Mapped[str] = mapped_column(String(120))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


class PurchaseListItem(Base):
    """Un renglón de la lista: un producto, o algo que no se vende (un insumo:
    harina, bolsas), con la cantidad a pedir. Un producto va una vez por lista."""
    __tablename__ = "purchase_list_items"
    __table_args__ = (
        CheckConstraint("product_id IS NOT NULL OR description IS NOT NULL", name="ck_purchase_items_what"),
        CheckConstraint("qty IS NULL OR qty > 0", name="ck_purchase_items_qty"),
        Index(
            "uq_purchase_items_list_product", "list_id", "product_id", unique=True,
            postgresql_where=text("product_id IS NOT NULL"), sqlite_where=text("product_id IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    list_id: Mapped[int] = mapped_column(ForeignKey("purchase_lists.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="CASCADE"), nullable=True, index=True)
    description: Mapped[str | None] = mapped_column(String(120), nullable=True)
    qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


PURCHASE_OPEN = "open"
PURCHASE_DONE = "done"


class Purchase(Base):
    """Una compra hecha desde una lista: se abre, se edita mientras se compra
    (cantidades y costos, guardados a cada cambio) y al finalizar se vuelve un
    egreso con su stock. Una lista tiene a lo sumo una en curso."""
    __tablename__ = "purchases"
    __table_args__ = (
        CheckConstraint("status IN ('open', 'done')", name="ck_purchases_status"),
        Index(
            "uq_purchases_open_list", "list_id", unique=True,
            postgresql_where=text("status = 'open'"), sqlite_where=text("status = 'open'"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    # Borrar la lista no borra lo comprado: queda el nombre que tenía.
    list_id: Mapped[int | None] = mapped_column(
        ForeignKey("purchase_lists.id", ondelete="SET NULL"), nullable=True, index=True)
    list_name: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(8), default=PURCHASE_OPEN, server_default=PURCHASE_OPEN)
    purchase_date: Mapped[date] = mapped_column(Date)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    expense_entry_id: Mapped[int | None] = mapped_column(
        ForeignKey("expense_entries.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc).replace(tzinfo=None))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # El comprobante, si se cargó: tipo ("A", "B", "C", "Ticket", "Remito", "Otro") y número ("0001-00001234").
    invoice_type: Mapped[str | None] = mapped_column(String(12), nullable=True)
    invoice_number: Mapped[str | None] = mapped_column(String(30), nullable=True)


class PurchaseLine(Base):
    """Un renglón de una compra. `item`: un producto o algo anotado, con cantidad
    y costo unitario. `extra`: un monto suelto que no es mercadería (IVA,
    percepciones, flete, un descuento en negativo) para que el total cierre con
    la factura."""
    __tablename__ = "purchase_lines"
    __table_args__ = (
        CheckConstraint("kind IN ('item', 'extra')", name="ck_purchase_lines_kind"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    purchase_id: Mapped[int] = mapped_column(ForeignKey("purchases.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    kind: Mapped[str] = mapped_column(String(8), default="item")
    product_id: Mapped[int | None] = mapped_column(
        ForeignKey("products.id", ondelete="CASCADE"), nullable=True, index=True)
    description: Mapped[str | None] = mapped_column(String(120), nullable=True)
    qty: Mapped[Decimal | None] = mapped_column(Numeric(12, 3), nullable=True)
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    amount: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    # Algo anotado a mano que, al finalizar, pasa a ser un producto de reventa
    # por unidad (con lo pagado como costo) y entra al stock.
    add_to_stock: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
