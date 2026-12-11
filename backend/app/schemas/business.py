from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

PayeeKind = Literal["proveedor", "empleado", "otro"]


class PayeeCreate(BaseModel):
    name: str
    kind: PayeeKind = "proveedor"
    default_category_id: int | None = None
    notes: str | None = None


class PayeeUpdate(BaseModel):
    """Sólo se aplica lo que viene en el body: un `null` explícito en
    `default_category_id` o `notes` los borra."""
    name: str | None = None
    kind: PayeeKind | None = None
    default_category_id: int | None = None
    notes: str | None = None
    is_active: bool | None = None


class PayeeOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    name: str
    kind: str
    default_category_id: int | None = None
    notes: str | None = None
    is_active: bool = True


# ── Productos ────────────────────────────────────────────────────────────────

ProductKind = Literal["reventa", "elaborado"]
ProductUnit = Literal["unidad", "porcion", "kg"]
# Por costo (las listas le suman su margen) o con precio de venta propio.
ProductPricing = Literal["costo", "precio"]


class ProductSuggestionOut(BaseModel):
    name: str
    sale_id: int


class ProductCreate(BaseModel):
    name: str
    kind: ProductKind = "elaborado"
    unit: ProductUnit = "unidad"
    cost: Decimal | None = None
    # Sin decir: un elaborado con `price` va con precio propio, el resto por costo.
    pricing: ProductPricing | None = None
    price: Decimal | None = None
    # Sin decir: los de reventa llevan stock y los elaborados no.
    track_stock: bool | None = None
    min_stock: Decimal | None = None
    barcode: str | None = None


class ProductUpdate(BaseModel):
    name: str | None = None
    kind: ProductKind | None = None
    unit: ProductUnit | None = None
    cost: Decimal | None = None
    pricing: ProductPricing | None = None
    price: Decimal | None = None
    track_stock: bool | None = None
    min_stock: Decimal | None = None
    # Un `null` explícito lo saca.
    barcode: str | None = None
    is_active: bool | None = None
    # La lista de compras donde se repone; un `null` explícito lo saca.
    purchase_list_id: int | None = None


class ProductOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    name: str
    kind: str
    unit: str
    cost: Decimal | None = None
    pricing: str = "costo"
    price: Decimal | None = None
    # El de la lista predeterminada (lo calcula `price_lists.attach_prices`):
    # lo que propone una venta. Para escribir, van `cost` o `price`.
    sale_price: Decimal | None = None
    track_stock: bool = False
    min_stock: Decimal | None = None
    barcode: str | None = None
    purchase_list_id: int | None = None
    color: str | None = None
    photo_rev: int | None = None
    is_active: bool = True


# ── Ventas ───────────────────────────────────────────────────────────────────

# La clave del medio: uno de los de siempre ("efectivo", "mercadopago"…) o uno
# propio del negocio. La valida el servicio contra `payment_methods`.
PaymentMethodKey = Annotated[str, Field(min_length=1, max_length=20)]


class SaleLineIn(BaseModel):
    """Un producto del catálogo o un texto libre ("2 porciones de tarta")."""
    product_id: int | None = None
    description: str | None = None
    qty: Decimal = Decimal(1)
    unit_price: Decimal | None = None


class SalePaymentIn(BaseModel):
    method: PaymentMethodKey
    amount: Decimal


class SaleIn(BaseModel):
    sale_date: date
    lines: list[SaleLineIn] = []
    payments: list[SalePaymentIn]
    notes: str | None = None
    # El id que el celular le pone a cada alta: un doble toque o un reintento
    # con mala señal devuelve la misma venta en vez de cobrar dos veces.
    client_ref: str | None = Field(default=None, max_length=36)
    # La lista con que se vendió; sin decir, la predeterminada.
    price_list_id: int | None = None
    # A quién (opcional). Con un pago "a_cuenta" es obligatorio: queda debiendo.
    customer_id: int | None = None
    # Cuándo vence lo que quedó a cuenta (opcional).
    due_date: date | None = None


class CloseIn(BaseModel):
    """Lo CONTADO al cerrar el día, por medio de pago. Un medio que no viene es
    un medio en el que no se contó nada. `units`: lo que salió de cada
    producto con stock (sólo `product_id` y `qty`)."""
    counted: list[SalePaymentIn]
    units: list[SaleLineIn] = []
    notes: str | None = None


class SaleLineOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    product_id: int | None = None
    description: str | None = None
    qty: Decimal
    unit_price: Decimal | None = None


class SalePaymentOut(BaseModel):
    model_config = {"from_attributes": True}

    method: str
    amount: Decimal


class SaleOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    sale_date: date
    kind: str
    total: Decimal
    source: str
    notes: str | None = None
    price_list_id: int | None = None
    customer_id: int | None = None
    due_date: date | None = None
    created_at: datetime
    updated_at: datetime
    lines: list[SaleLineOut] = []
    payments: list[SalePaymentOut] = []


class MethodLine(BaseModel):
    method: str
    # Lo que tendría que haber entrado por este medio: los tickets (sin lo que
    # quedó a cuenta) más lo que se cobró de cuentas de clientes.
    ticketed: Decimal
    # Sólo con cierre: lo contado, y contado − ventas (negativo = falta plata).
    counted: Decimal | None = None
    diff: Decimal | None = None


class DaySummary(BaseModel):
    sale_date: date
    tickets: list[SaleOut]
    close: SaleOut | None = None
    by_method: list[MethodLine]
    ticketed_total: Decimal
    counted_total: Decimal | None = None
    # Lo que entra al libro: lo contado si hay cierre, si no la suma de las ventas.
    total: Decimal
    warnings: list[str] = []
    # Lo que quedó a cuenta en el día (no entra en el total: suma el día que se cobre).
    on_account: Decimal = Decimal(0)
    # Lo cobrado de cuentas de clientes en el día (ya está en `ticketed` y en el total).
    collected: Decimal = Decimal(0)
    collections: list["CustomerPaymentOut"] = []


class DayBrief(BaseModel):
    sale_date: date
    total: Decimal
    tickets: int
    closed: bool



# ── Stock ────────────────────────────────────────────────────────────────────

class StockLineIn(BaseModel):
    """Lo que entra al stock con una compra."""
    product_id: int
    qty: Decimal
    unit_cost: Decimal | None = None


class StockMovementIn(BaseModel):
    product_id: int
    kind: Literal["produccion", "merma", "compra"]
    # En positivo: el tipo decide si suma o resta.
    qty: Decimal
    movement_date: date
    unit_cost: Decimal | None = None
    expires_on: date | None = None
    notes: str | None = None


class StockCountIn(BaseModel):
    product_id: int
    counted_qty: Decimal


class StockCountsIn(BaseModel):
    movement_date: date
    counts: list[StockCountIn]


class StockMovementOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    product_id: int
    kind: str
    qty: Decimal
    movement_date: date
    unit_cost: Decimal | None = None
    expires_on: date | None = None
    counted_qty: Decimal | None = None
    expense_entry_id: int | None = None
    sale_id: int | None = None
    notes: str | None = None


class StockLevelOut(BaseModel):
    product_id: int
    name: str
    unit: str
    on_hand: Decimal
    min_stock: Decimal | None = None
    alert: str | None = None  # "negativo" | "bajo"
    kind: str | None = None
    purchase_list_id: int | None = None


# ── Medios de pago ───────────────────────────────────────────────────────────

class PaymentMethodCreate(BaseModel):
    label: str


class PaymentMethodUpdate(BaseModel):
    label: str | None = None
    is_active: bool | None = None


class PaymentMethodOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    key: str
    label: str
    is_active: bool
    # Uno de los 6 de siempre: no se renombra.
    is_default: bool = False


# ── Listas de precios ────────────────────────────────────────────────────────

class PriceListIn(BaseModel):
    name: str
    markup_pct: Decimal = Decimal(0)
    rounding: int = 0
    is_default: bool = False


class PriceListUpdate(BaseModel):
    name: str | None = None
    markup_pct: Decimal | None = None
    rounding: int | None = None
    is_default: bool | None = None
    is_active: bool | None = None


class PriceListOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    name: str
    markup_pct: Decimal
    rounding: int
    is_default: bool
    is_active: bool
    # El link público del catálogo (NULL = no se comparte) y a qué WhatsApp van los pedidos.
    catalog_token: str | None = None
    catalog_phone: str | None = None


class CatalogShareIn(BaseModel):
    """Prende el catálogo de la lista. Sin `phone`, queda el que tenía o el
    WhatsApp vinculado de quien lo prende; `regenerate` cambia el link."""
    phone: str | None = None
    regenerate: bool = False


class CatalogProductOut(BaseModel):
    id: int
    name: str
    unit: str
    price: Decimal
    color: str | None = None
    photo_rev: int | None = None


class CatalogOut(BaseModel):
    business: str
    phone: str | None = None
    products: list[CatalogProductOut]


class PriceListItemIn(BaseModel):
    """Precio fijo en esta lista, o afuera. Los dos vacíos: vuelve a la regla."""
    price: Decimal | None = None
    excluded: bool = False


class PriceListExcludedIn(BaseModel):
    """Los productos que quedan afuera de la lista; todos los demás van."""
    product_ids: list[int] = Field(default_factory=list, max_length=5000)


class ProductPriceOut(BaseModel):
    """Un producto en una lista: el precio que queda y de dónde sale."""
    product_id: int
    price: Decimal | None = None
    # "regla" (costo + margen), "producto" (su precio propio), "fijo" o "afuera".
    source: str


# ── Actualización de precios ─────────────────────────────────────────────────

PriceUpdateScope = Literal["todos", "reventa", "elaborado", "seleccion"]


class PriceUpdateIn(BaseModel):
    """A qué productos, y cuánto: un % o un monto. En la vista previa
    `product_ids` acota la selección; al aplicar, son los que quedaron tildados."""
    scope: PriceUpdateScope = "todos"
    product_ids: list[int] | None = None
    mode: Literal["pct", "monto"] = "pct"
    value: Decimal
    rounding: int = 0
    # Subir también los precios fijos que el producto tiene en las listas.
    include_fixed: bool = True


class PriceUpdateFixedOut(BaseModel):
    list_id: int
    list_name: str
    old: Decimal
    new: Decimal | None = None


class PriceUpdateRowOut(BaseModel):
    product_id: int
    name: str
    field: str  # costo | precio
    old: Decimal | None = None
    new: Decimal | None = None
    # El precio en la lista predeterminada, antes y después.
    sale_old: Decimal | None = None
    sale_new: Decimal | None = None
    # Tiene precio fijo en la predeterminada: actualizarlo no cambia lo de venta.
    sale_fixed: bool = False
    # Sus precios fijos en las listas activas, antes y después.
    fixed: list[PriceUpdateFixedOut] = []
    # Por qué no se puede actualizar ("sin costo", "quedaría negativo").
    skip: str | None = None


class PriceUpdateOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    scope: str
    mode: str
    value: Decimal
    count: int
    created_at: datetime
    undone_at: datetime | None = None


class PriceChangeOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    field: str
    list_name: str | None = None
    old_value: Decimal | None = None
    new_value: Decimal | None = None
    source: str
    created_at: datetime


class CostSuggestionOut(BaseModel):
    """Una compra que trajo otro costo que el cargado."""
    product_id: int
    name: str
    cost: Decimal | None = None
    purchase_cost: Decimal
    purchase_date: date


class PriceHistoryOut(BaseModel):
    changes: list[PriceChangeOut]
    suggestion: CostSuggestionOut | None = None


class CostSuggestionsApplyIn(BaseModel):
    product_ids: list[int]



# ── Clientes y cuenta corriente ──────────────────────────────────────────────

class CustomerCreate(BaseModel):
    name: str
    phone: str | None = None
    price_list_id: int | None = None
    notes: str | None = None


class CustomerUpdate(BaseModel):
    """Sólo se aplica lo que viene: un `null` explícito borra teléfono, lista o nota."""
    name: str | None = None
    phone: str | None = None
    price_list_id: int | None = None
    notes: str | None = None
    is_active: bool | None = None


class CustomerDueOut(BaseModel):
    """Un vencimiento de cuenta corriente todavía sin cobrar, para el calendario."""
    customer_id: int
    name: str
    due_date: date
    amount: Decimal
    overdue: bool


class CustomerOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    name: str
    phone: str | None = None
    price_list_id: int | None = None
    notes: str | None = None
    is_active: bool = True
    # Lo que debe (negativo = tiene a favor) y cuánto de eso ya venció.
    balance: Decimal = Decimal(0)
    overdue: Decimal = Decimal(0)
    # El vencimiento más próximo de lo que todavía debe.
    next_due: date | None = None


class CustomerPaymentIn(BaseModel):
    amount: Decimal
    method: PaymentMethodKey
    pay_date: date | None = None
    notes: str | None = None
    client_ref: str | None = Field(default=None, max_length=36)


class CustomerPaymentOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    customer_id: int
    pay_date: date
    amount: Decimal
    method: str
    notes: str | None = None
    created_at: datetime


class AccountEntryOut(BaseModel):
    """Un renglón de la cuenta: una venta a cuenta o un pago."""
    kind: Literal["venta", "pago"]
    id: int
    entry_date: date
    amount: Decimal
    due_date: date | None = None
    method: str | None = None
    # Qué se llevó, en una venta ("3 × Empanada").
    sale_id: int | None = None
    # Lo que debía después de este renglón.
    balance: Decimal


class CustomerAccountOut(BaseModel):
    customer: CustomerOut
    entries: list[AccountEntryOut]


DaySummary.model_rebuild()


# ── Listas de compras ─────────────────────────────────────────────────────────

class PurchaseListIn(BaseModel):
    name: str


class PurchaseItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    list_id: int
    product_id: int | None = None
    description: str | None = None
    qty: Decimal | None = None


class PurchaseListOut(BaseModel):
    id: int
    name: str
    items: list[PurchaseItemOut] = []
    # La compra que se está haciendo con esta lista, para retomarla.
    open_purchase_id: int | None = None


class PurchaseItemIn(BaseModel):
    product_id: int | None = None
    description: str | None = None
    qty: Decimal | None = None
    # El producto ya está en otra lista: True lo saca de allá, False lo deja en las dos.
    move: bool = False


class PurchaseItemUpdate(BaseModel):
    qty: Decimal | None = None
    description: str | None = None
    list_id: int | None = None


class PurchaseLineIn(BaseModel):
    kind: Literal["item", "extra"] = "item"
    product_id: int | None = None
    description: str | None = None
    qty: Decimal | None = None
    unit_cost: Decimal | None = None
    amount: Decimal | None = None
    # Sólo en algo anotado a mano: al finalizar se crea como producto y entra al stock.
    add_to_stock: bool = False


class PurchaseLineOut(PurchaseLineIn):
    model_config = ConfigDict(from_attributes=True)

    id: int
    # Para mostrarla sin pedir los productos: el nombre (del producto o lo anotado) y su unidad.
    name: str | None = None
    unit: str | None = None


class PurchaseOut(BaseModel):
    id: int
    list_id: int | None = None
    list_name: str
    status: str
    purchase_date: date
    expense_entry_id: int | None = None
    lines: list[PurchaseLineOut] = []
    total: Decimal
    invoice_type: str | None = None
    invoice_number: str | None = None
    # "Factura A 0001-00001234", listo para mostrar.
    invoice_label: str | None = None


class PurchaseDraftIn(BaseModel):
    purchase_date: date | None = None
    lines: list[PurchaseLineIn] = []


class PurchaseFinishIn(BaseModel):
    payment_method: str
    payee_id: int | None = None
    # Registrar como proveedor a alguien que todavía no lo es (o reusar el que se llama igual).
    new_payee_name: str | None = None
    update_costs: bool = True
    # Qué pasa con la lista: queda igual, queda vacía o se borra.
    list_action: Literal["keep", "clear", "delete"] = "keep"
    # El comprobante, opcional.
    invoice_type: str | None = None
    invoice_number: str | None = None


class PurchaseFinishOut(BaseModel):
    expense_entry_id: int
    total: Decimal
    updated_costs: int
    created_products: int = 0
